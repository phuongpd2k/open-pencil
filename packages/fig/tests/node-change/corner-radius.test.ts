import { describe, expect, test } from 'bun:test'

import { nodeChangeToProps } from '#fig/node-change/index'

import type { NodeChange } from '@open-pencil/kiwi/fig/codec'

function read(change: Partial<NodeChange>) {
  return nodeChangeToProps({ type: 'FRAME', size: { x: 390, y: 631 }, ...change } as NodeChange, [])
}

// Figma desktop, 2026-11-28: a frame whose top corners are 20 and bottom corners 0, which had a
// uniform radius of 8 before, saves `cornerRadius: 8` with only the two top corner fields. The
// plugin API reads its bottom corners as 0 and its `cornerRadius` as mixed.
describe('corner radius records', () => {
  test('read an independent corner Figma left out as square, not as the uniform radius', () => {
    expect(
      read({
        cornerRadius: 8,
        rectangleCornerRadiiIndependent: true,
        rectangleTopLeftCornerRadius: 20,
        rectangleTopRightCornerRadius: 20
      })
    ).toMatchObject({
      independentCorners: true,
      topLeftRadius: 20,
      topRightRadius: 20,
      bottomRightRadius: 0,
      bottomLeftRadius: 0
    })
  })

  test('read the uniform radius for corners that are not independent', () => {
    expect(read({ cornerRadius: 8 })).toMatchObject({
      independentCorners: false,
      cornerRadius: 8,
      topLeftRadius: 8,
      topRightRadius: 8,
      bottomRightRadius: 8,
      bottomLeftRadius: 8
    })
  })
})
