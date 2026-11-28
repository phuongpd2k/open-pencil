import { expect, test } from 'bun:test'

import { nodeChangeToProps, sceneNodeToKiwi } from '#fig/node-change/index'

import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'

// Figma desktop, 2026-11-28: a frame with "Strokes: Included" in its auto layout settings saves
// `bordersTakeSpace`, and the plugin API reads its `strokesIncludedInLayout` as true.
test('reads whether strokes take room in auto layout from the field that saves it', () => {
  const read = (change: Partial<NodeChange>) =>
    nodeChangeToProps(
      { type: 'FRAME', size: { x: 100, y: 40 }, stackMode: 'HORIZONTAL', ...change } as NodeChange,
      []
    )
  expect(read({ bordersTakeSpace: true }).strokesIncludedInLayout).toBe(true)
  expect(read({ bordersTakeSpace: false }).strokesIncludedInLayout).toBe(false)
  expect(read({}).strokesIncludedInLayout).toBe(false)
})

test('writes it under the field it reads it from', () => {
  const graph = new SceneGraph()
  const frame = graph.createNode('FRAME', graph.getPages()[0].id, {
    layoutMode: 'HORIZONTAL',
    strokesIncludedInLayout: true
  })
  const [written] = sceneNodeToKiwi(frame, { sessionID: 1, localID: 1 }, 0, { value: 2 }, graph, [])
  expect(written.bordersTakeSpace).toBe(true)
  expect(nodeChangeToProps(written, []).strokesIncludedInLayout).toBe(true)
})
