import { expect, test } from 'bun:test'

import { materializeDocument } from '@open-pencil/fig'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'

for (const autoLayout of [false, true]) {
  for (const horizontalConstraint of ['MAX', 'STRETCH'] as const) {
    test(`resized occurrence applies ${horizontalConstraint} constraints without repair (auto-layout=${autoLayout})`, () => {
      const guid = (localID: number) => ({ sessionID: 1, localID })
      const changes: NodeChange[] = [
        { guid: guid(0), type: 'DOCUMENT' },
        { guid: guid(1), type: 'CANVAS', parentIndex: { guid: guid(0), position: '!' } },
        {
          guid: guid(2),
          type: 'SYMBOL',
          stackMode: autoLayout ? 'HORIZONTAL' : 'NONE',
          size: { x: 100, y: 80 },
          parentIndex: { guid: guid(1), position: '!' }
        },
        {
          guid: guid(3),
          type: 'RECTANGLE',
          parentIndex: { guid: guid(2), position: '!' },
          size: { x: horizontalConstraint === 'MAX' ? 10 : 80, y: 60 },
          transform: {
            m00: 1,
            m01: 0,
            m02: horizontalConstraint === 'MAX' ? 80 : 10,
            m10: 0,
            m11: 1,
            m12: 10
          },
          horizontalConstraint,
          stackPositioning: 'ABSOLUTE',
          verticalConstraint: 'STRETCH'
        },
        {
          guid: guid(4),
          type: 'INSTANCE',
          parentIndex: { guid: guid(1), position: '"' },
          size: { x: 200, y: 120 },
          symbolData: { symbolID: guid(2) }
        }
      ]
      const { graph, sources } = materializeDocument(changes)
      const instance = sources.get('1:4')
      if (!instance) throw new Error('Missing instance')
      expect(graph.getChildren(instance)[0]).toMatchObject({
        x: horizontalConstraint === 'MAX' ? 180 : 10,
        y: 10,
        width: horizontalConstraint === 'MAX' ? 10 : 180,
        height: 100
      })
      const placed = changes.find((node) => node.type === 'INSTANCE')
      if (!placed) throw new Error('Missing source instance')
      placed.derivedSymbolData = [
        {
          guidPath: { guids: [guid(3)] },
          size: { x: 37, y: 42 },
          transform: { m00: 1, m01: 0, m02: 19, m10: 0, m11: 1, m12: 23 }
        }
      ]
      const saved = materializeDocument(changes, [], { derivedBounds: true })
      const savedId = saved.sources.get('1:4')
      if (!savedId) throw new Error('Missing saved instance')
      expect(saved.graph.getChildren(savedId)[0]).toMatchObject({
        x: 19,
        y: 23,
        width: 37,
        height: 42
      })
    })
  }
}

function resizedInstance(size: number, layers: NodeChange[]) {
  const guid = (localID: number) => ({ sessionID: 1, localID })
  const { graph, sources } = materializeDocument([
    { guid: guid(0), type: 'DOCUMENT' },
    { guid: guid(1), type: 'CANVAS', parentIndex: { guid: guid(0), position: '!' } },
    {
      guid: guid(2),
      type: 'SYMBOL',
      parentIndex: { guid: guid(1), position: '!' },
      size: { x: 24, y: 24 }
    },
    ...layers,
    {
      guid: guid(9),
      type: 'INSTANCE',
      parentIndex: { guid: guid(1), position: '"' },
      size: { x: size, y: size },
      symbolData: { symbolID: guid(2) }
    }
  ])
  const instance = sources.get('1:9')
  if (!instance) throw new Error('Missing instance')
  return { graph, instance }
}

// Figma desktop, 2026-11-28: a 24px icon whose strokes sit in two nested groups, placed at 22px
// with no saved derived bounds, reads its outer group as 20.17 square at (0.92, 0.92).
test('a resized occurrence resizes the layers of a group against its frame and refits the group', () => {
  const guid = (localID: number) => ({ sessionID: 1, localID })
  const { graph, instance } = resizedInstance(22, [
    {
      guid: guid(3),
      type: 'FRAME',
      resizeToFit: true,
      parentIndex: { guid: guid(2), position: '!' },
      size: { x: 22, y: 22 },
      transform: { m00: 1, m01: 0, m02: 1, m10: 0, m11: 1, m12: 1 }
    },
    {
      guid: guid(4),
      type: 'FRAME',
      resizeToFit: true,
      parentIndex: { guid: guid(3), position: '!' },
      size: { x: 22, y: 22 }
    },
    {
      guid: guid(5),
      type: 'RECTANGLE',
      parentIndex: { guid: guid(4), position: '!' },
      size: { x: 22, y: 22 },
      horizontalConstraint: 'SCALE',
      verticalConstraint: 'SCALE'
    },
    {
      guid: guid(6),
      type: 'RECTANGLE',
      parentIndex: { guid: guid(4), position: '"' },
      size: { x: 12, y: 6 },
      transform: { m00: 1, m01: 0, m02: 3, m10: 0, m11: 1, m12: 6 },
      horizontalConstraint: 'SCALE',
      verticalConstraint: 'SCALE'
    }
  ])
  const scale = 22 / 24
  const [outer] = graph.getChildren(instance)
  const [inner] = graph.getChildren(outer.id)
  const [, inset] = graph.getChildren(inner.id)
  expect(outer.x).toBeCloseTo(scale)
  expect(outer.y).toBeCloseTo(scale)
  expect(outer.width).toBeCloseTo(22 * scale)
  expect(outer.height).toBeCloseTo(22 * scale)
  expect(inner.x).toBeCloseTo(0)
  expect(inner.width).toBeCloseTo(22 * scale)
  expect(inset.x).toBeCloseTo(3 * scale)
  expect(inset.y).toBeCloseTo(6 * scale)
  expect(inset.width).toBeCloseTo(12 * scale)
  expect(inset.height).toBeCloseTo(6 * scale)
})

// Figma desktop, 2026-11-28: a 14px frame at (5, 5) of a 24px component, centred horizontally,
// scaled vertically and keeping its proportions, reads 8.17 square at (2.92, 2.92) in a 14px
// instance, 7 at (2.5, 2.5) in a 12px one and 5.83 at (2.08, 2.08) in a 10px one.
for (const size of [14, 12, 10]) {
  test(`a centred layer that keeps its proportions scales on both axes (${size}px)`, () => {
    const guid = (localID: number) => ({ sessionID: 1, localID })
    const { graph, instance } = resizedInstance(size, [
      {
        guid: guid(3),
        type: 'FRAME',
        parentIndex: { guid: guid(2), position: '!' },
        size: { x: 14, y: 14 },
        transform: { m00: 1, m01: 0, m02: 5, m10: 0, m11: 1, m12: 5 },
        targetAspectRatio: { value: { x: 24, y: 24 } },
        horizontalConstraint: 'CENTER',
        verticalConstraint: 'SCALE'
      }
    ])
    const [layer] = graph.getChildren(instance)
    const scale = size / 24
    expect(layer.width).toBeCloseTo(14 * scale)
    expect(layer.height).toBeCloseTo(14 * scale)
    expect(layer.x).toBeCloseTo(5 * scale)
    expect(layer.y).toBeCloseTo(5 * scale)
  })
}
