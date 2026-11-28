import type { Matrix, Vector } from '@open-pencil/kiwi/fig'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { maxOf, minOf } from '@open-pencil/std/arrays'

import type { InstanceOccurrence } from './occurrence/types'
import { growInheritedOutlineScale } from './scale/outline'
import { uniformScaleOf } from './types'

export function applyPlacedConstraints(
  root: InstanceOccurrence,
  base: InstanceOccurrence | null,
  source: NodeChange
): void {
  if (!base?.properties.size || !source.size) return
  const scale = uniformScaleOf(source)
  resizeFreeformOccurrence(
    root,
    { x: base.properties.size.x * scale, y: base.properties.size.y * scale },
    source.size
  )
}

function constrainedAxis(
  position: number,
  size: number,
  before: number,
  after: number,
  constraint: string | undefined
) {
  const delta = after - before
  if (constraint === 'SCALE' && before > 0) {
    const factor = after / before
    return { position: position * factor, size: size * factor }
  }
  if (constraint === 'MAX') return { position: position + delta, size }
  if (constraint === 'CENTER') return { position: position + delta / 2, size }
  if (constraint === 'STRETCH') return { position, size: Math.max(0, size + delta) }
  return { position, size }
}

const IDENTITY: Matrix = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }

/** A group has no frame of its own: its layers answer to the frame the group stands in. */
function isUnrotatedGroup(props: NodeChange): boolean {
  const transform = props.transform ?? IDENTITY
  return (
    props.resizeToFit === true &&
    transform.m00 === 1 &&
    transform.m01 === 0 &&
    transform.m10 === 0 &&
    transform.m11 === 1
  )
}

/** The box a layer covers in its parent, whatever its rotation. */
function boundsInParent(props: NodeChange): { min: Vector; max: Vector } | null {
  if (!props.size) return null
  const { m00, m01, m02, m10, m11, m12 } = props.transform ?? IDENTITY
  const xs = [0, m00 * props.size.x, m01 * props.size.y, m00 * props.size.x + m01 * props.size.y]
  const ys = [0, m10 * props.size.x, m11 * props.size.y, m10 * props.size.x + m11 * props.size.y]
  return {
    min: { x: m02 + minOf(xs), y: m12 + minOf(ys) },
    max: { x: m02 + maxOf(xs), y: m12 + maxOf(ys) }
  }
}

/**
 * Resize a group's layers by their own constraints against the frame the group stands in, whose
 * origin is `origin` away from the group's parent, then fit the group to them.
 */
function resizeGroupOccurrence(
  group: InstanceOccurrence,
  origin: Vector,
  before: Vector,
  after: Vector
): void {
  const props = group.properties
  const transform = props.transform ?? IDENTITY
  const inFrame = { x: origin.x + transform.m02, y: origin.y + transform.m12 }
  let min: Vector | null = null
  let max: Vector | null = null
  for (const child of group.children) {
    resizeConstrainedOccurrence(child, inFrame, before, after)
    const bounds = boundsInParent(child.properties)
    if (!bounds) continue
    min = min ? { x: Math.min(min.x, bounds.min.x), y: Math.min(min.y, bounds.min.y) } : bounds.min
    max = max ? { x: Math.max(max.x, bounds.max.x), y: Math.max(max.y, bounds.max.y) } : bounds.max
  }
  if (!min || !max) return
  // The layers were placed from the group's old origin; the group now starts where they do.
  for (const child of group.children) {
    const placed = child.properties.transform
    if (placed)
      child.properties.transform = { ...placed, m02: placed.m02 - min.x, m12: placed.m12 - min.y }
  }
  props.size = { x: max.x - min.x, y: max.y - min.y }
  props.transform = { ...transform, m02: transform.m02 + min.x, m12: transform.m12 + min.y }
}

/**
 * A layer that keeps its proportions and scales along one axis while centred on the other takes
 * the scaled axis's factor on both, and stays centred.
 */
function proportionalFactor(props: NodeChange, before: Vector, after: Vector): number | null {
  if (!props.targetAspectRatio || before.x <= 0 || before.y <= 0) return null
  const horizontal = props.horizontalConstraint
  const vertical = props.verticalConstraint
  if (horizontal === 'CENTER' && vertical === 'SCALE') return after.y / before.y
  if (horizontal === 'SCALE' && vertical === 'CENTER') return after.x / before.x
  return null
}

/** Resize one layer of a frame going from `before` to `after`, `origin` away from its parent. */
function resizeConstrainedOccurrence(
  child: InstanceOccurrence,
  origin: Vector,
  before: Vector,
  after: Vector
): void {
  const props = child.properties
  if (!props.size) return
  if (isUnrotatedGroup(props) && child.children.length > 0) {
    resizeGroupOccurrence(child, origin, before, after)
    return
  }
  const transform = props.transform ?? IDENTITY
  const x = constrainedAxis(
    origin.x + transform.m02,
    props.size.x,
    before.x,
    after.x,
    props.horizontalConstraint
  )
  const y = constrainedAxis(
    origin.y + transform.m12,
    props.size.y,
    before.y,
    after.y,
    props.verticalConstraint
  )
  const factor = proportionalFactor(props, before, after)
  if (factor !== null) {
    const size = { x: props.size.x * factor, y: props.size.y * factor }
    x.position += (x.size - size.x) / 2
    y.position += (y.size - size.y) / 2
    x.size = size.x
    y.size = size.y
  }
  const size = { x: x.size, y: y.size }
  resizeFreeformOccurrence(child, props.size, size)
  if (props.type === 'VECTOR' && props.size.x > 0 && props.size.y > 0)
    growInheritedOutlineScale(child, size.x / props.size.x, size.y / props.size.y)
  props.size = size
  props.transform = { ...transform, m02: x.position - origin.x, m12: y.position - origin.y }
}

/** Apply freeform resize constraints in occurrence coordinates before saved derived bounds. */
export function resizeFreeformOccurrence(
  root: InstanceOccurrence,
  before: Vector,
  after: Vector
): void {
  if (before.x === after.x && before.y === after.y) return
  const autoLayout = root.properties.stackMode && root.properties.stackMode !== 'NONE'
  for (const child of root.children) {
    if (autoLayout && child.properties.stackPositioning !== 'ABSOLUTE') continue
    resizeConstrainedOccurrence(child, { x: 0, y: 0 }, before, after)
  }
}
