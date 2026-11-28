import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'
import { newStrokeGeometry, SIDE_STROKE_TYPES } from '@open-pencil/scene-graph/node-defaults'

import {
  assertProxyEditable,
  nodeId,
  raw,
  strokeOwner,
  updateNode,
  type NodeProxyInternals,
  type ProxyThis
} from '#core/figma-api/accessors/utils'
import { graphOf } from '#core/figma-api/graph'
import { finiteNumber, finiteNumberSchema } from '#core/figma-api/schema'
import {
  setDashPattern,
  setIndependentStrokeWeight,
  setStrokeAlign,
  setStrokeWeight
} from '#core/figma-api/strokes'
import { parseFigma } from '#core/figma-api/validation'

/** Stroke caps in the order Figma's schema lists them. */
const strokeCapSchema = v.picklist([
  'NONE',
  'ROUND',
  'SQUARE',
  'ARROW_LINES',
  'ARROW_EQUILATERAL',
  'DIAMOND_FILLED',
  'TRIANGLE_FILLED',
  'CIRCLE_FILLED'
])

const strokeJoinSchema = v.picklist(['MITER', 'BEVEL', 'ROUND'])

type IndependentWeightField =
  | 'borderTopWeight'
  | 'borderRightWeight'
  | 'borderBottomWeight'
  | 'borderLeftWeight'

const INDEPENDENT_WEIGHT_PROPERTIES = {
  borderTopWeight: 'strokeTopWeight',
  borderRightWeight: 'strokeRightWeight',
  borderBottomWeight: 'strokeBottomWeight',
  borderLeftWeight: 'strokeLeftWeight'
} as const satisfies Record<IndependentWeightField, string>

/** Whether the layer's sides keep weights of their own, or it has no sides to give one. */
function sidesSetApart(node: SceneNode): boolean {
  return node.independentStrokeWeights || !SIDE_STROKE_TYPES.has(node.type)
}

function independentWeight(internals: NodeProxyInternals, field: IndependentWeightField) {
  return {
    get(this: ProxyThis): number {
      const node = raw(this, internals)
      // Sides that share the stroke's weight each read it, as in Figma.
      return sidesSetApart(node) ? node[field] : node.strokeWeight
    },
    set(this: ProxyThis, value: unknown) {
      const weight = finiteNumber(value, INDEPENDENT_WEIGHT_PROPERTIES[field])
      assertProxyEditable(this, internals)
      setIndependentStrokeWeight(graphOf(this), nodeId(this, internals), field, weight)
    }
  }
}

export function installStrokeNodeProxyAccessors(
  prototype: object,
  internals: NodeProxyInternals,
  mixed: symbol
): void {
  Object.defineProperties(prototype, {
    // Figma keeps stroke weight and alignment on the node, with or without strokes.
    strokeWeight: {
      get(this: ProxyThis): number | symbol {
        const node = raw(strokeOwner(this, internals), internals)
        const weight = newStrokeGeometry(node).weight
        if (!node.independentStrokeWeights || !SIDE_STROKE_TYPES.has(node.type)) return weight
        // Sides set apart read as one weight while they agree, as corner radii do in Figma.
        const { borderTopWeight, borderRightWeight, borderBottomWeight, borderLeftWeight } = node
        const agree = [borderRightWeight, borderBottomWeight, borderLeftWeight].every(
          (side) => side === borderTopWeight
        )
        return agree ? borderTopWeight : mixed
      },
      set(this: ProxyThis, value: unknown) {
        const weight = finiteNumber(value, 'strokeWeight')
        assertProxyEditable(strokeOwner(this, internals), internals)
        setStrokeWeight(graphOf(this), raw(strokeOwner(this, internals), internals), weight)
      }
    },
    strokeAlign: {
      get(this: ProxyThis): string {
        return newStrokeGeometry(raw(strokeOwner(this, internals), internals)).align
      },
      set(this: ProxyThis, value: SceneNode['strokeAlign']) {
        assertProxyEditable(strokeOwner(this, internals), internals)
        setStrokeAlign(graphOf(this), raw(strokeOwner(this, internals), internals), value)
      }
    },
    dashPattern: {
      get(this: ProxyThis): readonly number[] {
        return Object.freeze([...raw(strokeOwner(this, internals), internals).dashPattern])
      },
      set(this: ProxyThis, value: unknown) {
        const pattern = parseFigma(
          v.array(finiteNumberSchema),
          value,
          'set_dashPattern',
          'dashPattern'
        )
        assertProxyEditable(strokeOwner(this, internals), internals)
        setDashPattern(graphOf(this), raw(strokeOwner(this, internals), internals), pattern)
      }
    },
    strokeCap: {
      get(this: ProxyThis): string {
        return raw(this, internals).strokeCap
      },
      set(this: ProxyThis, value: unknown) {
        const strokeCap = parseFigma(strokeCapSchema, value, 'set_strokeCap', 'strokeCap')
        const node = raw(this, internals)
        updateNode(this, internals, {
          strokeCap,
          strokes: node.strokes.map((stroke) => ({ ...stroke, cap: strokeCap }))
        })
      }
    },
    strokeJoin: {
      get(this: ProxyThis): string {
        return raw(strokeOwner(this, internals), internals).strokeJoin
      },
      set(this: ProxyThis, value: unknown) {
        const strokeJoin = parseFigma(strokeJoinSchema, value, 'set_strokeJoin', 'strokeJoin')
        const owner = strokeOwner(this, internals)
        const node = raw(owner, internals)
        updateNode(owner, internals, {
          strokeJoin,
          strokes: node.strokes.map((stroke) => ({ ...stroke, join: strokeJoin }))
        })
      }
    },
    strokeMiterLimit: {
      get(this: ProxyThis): number {
        return raw(this, internals).strokeMiterLimit
      },
      set(this: ProxyThis, value: unknown) {
        updateNode(this, internals, { strokeMiterLimit: finiteNumber(value, 'strokeMiterLimit') })
      }
    },
    strokeTopWeight: independentWeight(internals, 'borderTopWeight'),
    strokeBottomWeight: independentWeight(internals, 'borderBottomWeight'),
    strokeLeftWeight: independentWeight(internals, 'borderLeftWeight'),
    strokeRightWeight: independentWeight(internals, 'borderRightWeight')
  })
}
