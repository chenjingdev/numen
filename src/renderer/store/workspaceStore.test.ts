import { describe, expect, it } from 'vitest'
import {
  currentCardPosition,
  currentCardSize,
  useWorkspaceStore,
  type SessionLayout,
} from './workspaceStore'

const layout: SessionLayout = {
  x: 120,
  y: 80,
  terminalWidth: 560,
  terminalHeight: 340,
  nodeWidth: 300,
  nodeHeight: 166,
  hidden: false,
}

describe('workspace representation geometry', () => {
  it('keeps terminal and node representations on the same visual center', () => {
    const terminalPosition = currentCardPosition(layout, 'terminal')
    const terminalSize = currentCardSize(layout, 'terminal')
    const nodePosition = currentCardPosition(layout, 'node')
    const nodeSize = currentCardSize(layout, 'node')

    expect({
      x: terminalPosition.x + terminalSize.width / 2,
      y: terminalPosition.y + terminalSize.height / 2,
    }).toEqual({
      x: nodePosition.x + nodeSize.width / 2,
      y: nodePosition.y + nodeSize.height / 2,
    })
  })

  it('stores the terminal top-left as the canonical session anchor', () => {
    expect(currentCardPosition(layout, 'terminal')).toEqual({ x: 120, y: 80 })
    expect(currentCardPosition(layout, 'node')).toEqual({ x: 250, y: 167 })
  })

  it('keeps a node top-left fixed during bottom-right resize', () => {
    const sessionId = 'geometry-test'
    useWorkspaceStore.setState({ layouts: { [sessionId]: layout } })
    const before = currentCardPosition(layout, 'node')

    useWorkspaceStore.getState().resizeSession(sessionId, 'node', 360, 206)

    const resized = useWorkspaceStore.getState().layouts[sessionId]
    expect(currentCardPosition(resized, 'node')).toEqual(before)
    expect(currentCardSize(resized, 'node')).toEqual({ width: 360, height: 206 })
  })
})
