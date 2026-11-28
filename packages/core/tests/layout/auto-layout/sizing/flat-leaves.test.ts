import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'

import { computeAllLayouts } from '#core/layout'

// Nuxt UI's separators, as Figma saved them in the Nuxt UI kit: a Fill line in a 20 px row stays a
// line, centred, and a vector with no width keeps none.
function row(child: 'LINE' | 'VECTOR') {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const frame = graph.createNode('FRAME', page.id, {
    width: 104,
    height: 20,
    layoutMode: 'HORIZONTAL',
    primaryAxisSizing: 'FIXED',
    counterAxisSizing: 'FIXED',
    counterAxisAlign: 'CENTER',
    primaryAxisAlign: 'CENTER'
  })
  const node = graph.createNode(child, frame.id, {
    width: child === 'LINE' ? 50 : 0,
    height: child === 'LINE' ? 0 : 20,
    layoutGrow: 1,
    layoutAlignSelf: 'STRETCH'
  })
  computeAllLayouts(graph, page.id)
  return node
}

describe('a line or vector with no extent on an axis', () => {
  test('a Fill line fills along the row and stays a line across it', () => {
    const line = row('LINE')
    expect([line.x, line.y, line.width, line.height]).toEqual([0, 10, 104, 0])
  })

  test('a vector with no width keeps none along the row', () => {
    const vector = row('VECTOR')
    expect([vector.x, vector.width, vector.height]).toEqual([52, 0, 20])
  })
})

// Figma desktop, 2026-11-28: a Hug row with 8 px between a 114 px text, an 18 px line turned
// upright and a 54 px text is 184 px wide, the second text at 130: the line takes no width.
describe('a turned layer with no layout of its own', () => {
  function turnedRow(turned: { type: 'LINE' | 'RECTANGLE'; width: number; height: number }) {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const frame = graph.createNode('FRAME', page.id, {
      width: 300,
      height: 29,
      layoutMode: 'HORIZONTAL',
      primaryAxisSizing: 'HUG',
      counterAxisSizing: 'FIXED',
      counterAxisAlign: 'CENTER',
      itemSpacing: 8
    })
    graph.createNode('RECTANGLE', frame.id, { width: 114, height: 29 })
    const { type, width, height } = turned
    const layer = graph.createNode(type, frame.id, { width, height, rotation: 90 })
    const last = graph.createNode('RECTANGLE', frame.id, { width: 54, height: 29 })
    computeAllLayouts(graph, page.id)
    return { frame, layer, last }
  }

  test('a line turned upright takes no room along a row', () => {
    const { frame, layer, last } = turnedRow({ type: 'LINE', width: 18, height: 0 })
    expect(frame.width).toBe(184)
    expect(last.x).toBe(130)
    // The line keeps its length and is centred on the box layout placed: x 122, y 5.5 to 23.5.
    expect([layer.x, layer.y, layer.width, layer.height]).toEqual([113, 14.5, 18, 0])
  })

  test('a turned rectangle takes the room of the box around it and keeps its size', () => {
    const { frame, layer, last } = turnedRow({ type: 'RECTANGLE', width: 20, height: 10 })
    expect(frame.width).toBe(114 + 8 + 10 + 8 + 54)
    expect(last.x).toBe(140)
    expect([layer.x, layer.y, layer.width, layer.height]).toEqual([117, 9.5, 20, 10])
  })
})
