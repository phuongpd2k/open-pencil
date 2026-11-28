//! Sizes and positions replayed for a whole page: an instance placed at another size than its
//! component moves and resizes its layers by their own constraints and sizes
//! (`packages/fig/src/instance-overrides/resize.ts`), and a uniform scale multiplies them
//! (`scale/layout.ts`).

use serde::Deserialize;

use super::{Properties, keeps};
use crate::expand::{MODES, SCALED, SIZE, Source, Step};
use crate::model::{
    ConstraintType, Matrix, NodeField, OptionalVector, StackMode, StackPositioning, Vector,
};

/// A layer's size and position, from its `size` and `transform`.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Geometry {
    pub size: Option<[f64; 2]>,
    /// `m00, m01, m02, m10, m11, m12`.
    pub transform: Option<[f64; 6]>,
}

/// The fields of an entry the replay reads; the rest are skipped in the bytes.
#[derive(Deserialize, Default)]
#[serde(default)]
struct Placed {
    size: Option<Vector>,
    transform: Option<Matrix>,
    #[serde(rename = "stackMode")]
    stack_mode: Option<StackMode>,
    #[serde(rename = "stackPositioning")]
    stack_positioning: Option<StackPositioning>,
    #[serde(rename = "horizontalConstraint")]
    horizontal: Option<ConstraintType>,
    #[serde(rename = "verticalConstraint")]
    vertical: Option<ConstraintType>,
    #[serde(rename = "resizeToFit")]
    resize_to_fit: Option<bool>,
    #[serde(rename = "targetAspectRatio")]
    target_aspect_ratio: Option<OptionalVector>,
}

/// What a resize reads of a layer besides its geometry.
#[derive(Clone, Default)]
struct Placement {
    auto_layout: bool,
    absolute: bool,
    horizontal: Option<ConstraintType>,
    vertical: Option<ConstraintType>,
    /// A group, which has no frame of its own.
    group: bool,
    /// Whether the layer keeps its proportions.
    proportional: bool,
}

/// A layer's position and size along one axis once its parent goes from `before` to `after`.
fn constrained(
    constraint: Option<&ConstraintType>,
    position: f64,
    size: f64,
    before: f64,
    after: f64,
) -> (f64, f64) {
    let delta = after - before;
    match constraint {
        Some(ConstraintType::Scale) if before > 0.0 => {
            let factor = after / before;
            (position * factor, size * factor)
        }
        Some(ConstraintType::Max) => (position + delta, size),
        Some(ConstraintType::Center) => (position + delta / 2.0, size),
        Some(ConstraintType::Stretch) => (position, (size + delta).max(0.0)),
        _ => (position, size),
    }
}

const IDENTITY: [f64; 6] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0];

fn matrix(m: &Matrix) -> [f64; 6] {
    [m.m00, m.m01, m.m02, m.m10, m.m11, m.m12]
}

impl Properties<'_> {
    /// Sizes and positions after every step, for every occurrence.
    pub(super) fn replay_geometry(&self) -> crate::Result<Vec<Geometry>> {
        let occurrences = &self.expansion.occurrences;
        let mut geometry = vec![Geometry::default(); occurrences.len()];
        let mut placement = vec![Placement::default(); occurrences.len()];
        // The size each occurrence had before its latest record layer: its component's size.
        let mut before: Vec<Option<[f64; 2]>> = vec![None; occurrences.len()];
        for step in &self.expansion.steps {
            match *step {
                Step::Layer(layer) => {
                    if matches!(layer.source, Source::DefaultName(_)) {
                        continue;
                    }
                    let Some(span) = self.span(layer.source) else {
                        continue;
                    };
                    let at = layer.target as usize;
                    if matches!(layer.source, Source::Record(_))
                        && layer.only & (SCALED | SIZE | MODES) == 0
                    {
                        before[at] = geometry[at].size;
                    }
                    let placed: Placed = self.decode(span)?;
                    let (shape, place) = (&mut geometry[at], &mut placement[at]);
                    let kept = |field| keeps(&layer, field);
                    if let Some(size) = placed.size.filter(|_| kept(NodeField::Size)) {
                        shape.size = Some([size.x, size.y]);
                    }
                    if let Some(transform) = placed.transform.filter(|_| kept(NodeField::Transform))
                    {
                        shape.transform = Some(matrix(&transform));
                    }
                    if let Some(mode) = placed.stack_mode.filter(|_| kept(NodeField::StackMode)) {
                        place.auto_layout =
                            !matches!(mode, StackMode::None | StackMode::Unlisted(_));
                    }
                    if let Some(mode) = placed
                        .stack_positioning
                        .filter(|_| kept(NodeField::StackPositioning))
                    {
                        place.absolute = mode == StackPositioning::Absolute;
                    }
                    if let Some(constraint) = placed
                        .horizontal
                        .filter(|_| kept(NodeField::HorizontalConstraint))
                    {
                        place.horizontal = Some(constraint);
                    }
                    if let Some(constraint) = placed
                        .vertical
                        .filter(|_| kept(NodeField::VerticalConstraint))
                    {
                        place.vertical = Some(constraint);
                    }
                    if let Some(fits) = placed
                        .resize_to_fit
                        .filter(|_| kept(NodeField::ResizeToFit))
                    {
                        place.group = fits;
                    }
                    if placed.target_aspect_ratio.is_some() && kept(NodeField::TargetAspectRatio) {
                        place.proportional = true;
                    }
                }
                Step::Scale { owner, factor } => {
                    let end = occurrences[owner as usize].end as usize;
                    for shape in &mut geometry[owner as usize..end] {
                        if let Some(size) = &mut shape.size {
                            size[0] *= factor;
                            size[1] *= factor;
                        }
                        if let Some(transform) = &mut shape.transform {
                            transform[2] *= factor;
                            transform[5] *= factor;
                        }
                    }
                }
                Step::Resize { owner, record } => {
                    let Some(base) = before[owner as usize] else {
                        continue;
                    };
                    let placed: Placed = self.decode(self.index.records[record as usize].span)?;
                    let Some(after) = placed.size else {
                        continue;
                    };
                    // An invalid scale is none, as expansion treats it.
                    let scale = f64::from(self.index.records[record as usize].scale);
                    let scale = if scale.is_finite() && scale > 0.0 {
                        scale
                    } else {
                        1.0
                    };
                    let base = [base[0] * scale, base[1] * scale];
                    self.resize(&mut geometry, &placement, owner, base, [after.x, after.y]);
                }
            }
        }
        Ok(geometry)
    }

    /// Freeform resize: an instance's layers follow their constraints, each layer's own layers
    /// following it in turn (`resizeFreeformOccurrence`).
    fn resize(
        &self,
        geometry: &mut [Geometry],
        placement: &[Placement],
        root: u32,
        before: [f64; 2],
        after: [f64; 2],
    ) {
        if before == after {
            return;
        }
        let auto_layout = placement[root as usize].auto_layout;
        let children: Vec<u32> = self.expansion.children_of(root).collect();
        for child in children {
            if auto_layout && !placement[child as usize].absolute {
                continue;
            }
            self.resize_constrained(geometry, placement, child, [0.0, 0.0], before, after);
        }
    }

    /// One layer of a frame going from `before` to `after`, `origin` away from its parent
    /// (`resizeConstrainedOccurrence`).
    fn resize_constrained(
        &self,
        geometry: &mut [Geometry],
        placement: &[Placement],
        child: u32,
        origin: [f64; 2],
        before: [f64; 2],
        after: [f64; 2],
    ) {
        let at = child as usize;
        let Some(size) = geometry[at].size else {
            return;
        };
        let transform = geometry[at].transform.unwrap_or(IDENTITY);
        let place = &placement[at];
        let unrotated = transform[0] == 1.0
            && transform[1] == 0.0
            && transform[3] == 0.0
            && transform[4] == 1.0;
        if place.group && unrotated && self.expansion.children_of(child).next().is_some() {
            self.resize_group(geometry, placement, child, origin, before, after);
            return;
        }
        let (mut x, mut width) = constrained(
            place.horizontal.as_ref(),
            origin[0] + transform[2],
            size[0],
            before[0],
            after[0],
        );
        let (mut y, mut height) = constrained(
            place.vertical.as_ref(),
            origin[1] + transform[5],
            size[1],
            before[1],
            after[1],
        );
        if let Some(factor) = proportional_factor(place, before, after) {
            x += (width - size[0] * factor) / 2.0;
            y += (height - size[1] * factor) / 2.0;
            width = size[0] * factor;
            height = size[1] * factor;
        }
        let resized = [width, height];
        self.resize(geometry, placement, child, size, resized);
        geometry[at].size = Some(resized);
        let mut moved = transform;
        moved[2] = x - origin[0];
        moved[5] = y - origin[1];
        geometry[at].transform = Some(moved);
    }

    /// A group's layers follow their constraints against the frame the group stands in, and the
    /// group then fits them (`resizeGroupOccurrence`).
    fn resize_group(
        &self,
        geometry: &mut [Geometry],
        placement: &[Placement],
        group: u32,
        origin: [f64; 2],
        before: [f64; 2],
        after: [f64; 2],
    ) {
        let at = group as usize;
        let transform = geometry[at].transform.unwrap_or(IDENTITY);
        let in_frame = [origin[0] + transform[2], origin[1] + transform[5]];
        let children: Vec<u32> = self.expansion.children_of(group).collect();
        let mut bounds: Option<([f64; 2], [f64; 2])> = None;
        for &child in &children {
            self.resize_constrained(geometry, placement, child, in_frame, before, after);
            let Some((min, max)) = bounds_in_parent(&geometry[child as usize]) else {
                continue;
            };
            bounds = Some(match bounds {
                Some((low, high)) => (
                    [low[0].min(min[0]), low[1].min(min[1])],
                    [high[0].max(max[0]), high[1].max(max[1])],
                ),
                None => (min, max),
            });
        }
        let Some((min, max)) = bounds else {
            return;
        };
        // The layers were placed from the group's old origin; the group now starts where they do.
        for &child in &children {
            if let Some(placed) = &mut geometry[child as usize].transform {
                placed[2] -= min[0];
                placed[5] -= min[1];
            }
        }
        geometry[at].size = Some([max[0] - min[0], max[1] - min[1]]);
        let mut moved = transform;
        moved[2] += min[0];
        moved[5] += min[1];
        geometry[at].transform = Some(moved);
    }
}

/// The factor a layer that keeps its proportions takes on both axes when it scales along one and
/// is centred on the other (`proportionalFactor`).
fn proportional_factor(place: &Placement, before: [f64; 2], after: [f64; 2]) -> Option<f64> {
    if !place.proportional || before[0] <= 0.0 || before[1] <= 0.0 {
        return None;
    }
    match (place.horizontal.as_ref(), place.vertical.as_ref()) {
        (Some(ConstraintType::Center), Some(ConstraintType::Scale)) => Some(after[1] / before[1]),
        (Some(ConstraintType::Scale), Some(ConstraintType::Center)) => Some(after[0] / before[0]),
        _ => None,
    }
}

/// The box a layer covers in its parent, whatever its rotation (`boundsInParent`).
fn bounds_in_parent(shape: &Geometry) -> Option<([f64; 2], [f64; 2])> {
    let size = shape.size?;
    let [m00, m01, m02, m10, m11, m12] = shape.transform.unwrap_or(IDENTITY);
    let xs = [
        0.0,
        m00 * size[0],
        m01 * size[1],
        m00 * size[0] + m01 * size[1],
    ];
    let ys = [
        0.0,
        m10 * size[0],
        m11 * size[1],
        m10 * size[0] + m11 * size[1],
    ];
    let low = |values: [f64; 4]| values.into_iter().fold(f64::INFINITY, f64::min);
    let high = |values: [f64; 4]| values.into_iter().fold(f64::NEG_INFINITY, f64::max);
    Some((
        [m02 + low(xs), m12 + low(ys)],
        [m02 + high(xs), m12 + high(ys)],
    ))
}
