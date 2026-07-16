import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { TerminalSession } from '../../shared/contracts'

export type RepresentationMode = 'terminal' | 'node'

export interface SessionLayout {
  x: number
  y: number
  terminalWidth: number
  terminalHeight: number
  nodeWidth: number
  nodeHeight: number
  hidden: boolean
}

export interface Viewport {
  x: number
  y: number
  zoom: number
}

interface WorkspaceState {
  sessions: TerminalSession[]
  layouts: Record<string, SessionLayout>
  selectedId: string | null
  representation: RepresentationMode
  viewport: Viewport
  workspaceCwd: string | null
  syncSessions: (sessions: TerminalSession[]) => void
  addSession: (session: TerminalSession, point?: { x: number; y: number }) => void
  updateSession: (session: TerminalSession) => void
  removeSession: (id: string) => void
  setSelected: (id: string | null) => void
  setRepresentation: (mode: RepresentationMode) => void
  setViewport: (viewport: Viewport) => void
  moveSession: (id: string, x: number, y: number) => void
  resizeSession: (id: string, mode: RepresentationMode, width: number, height: number) => void
  setHidden: (id: string, hidden: boolean) => void
  setWorkspaceCwd: (cwd: string) => void
}

const DEFAULT_LAYOUT: Omit<SessionLayout, 'x' | 'y'> = {
  terminalWidth: 560,
  terminalHeight: 340,
  nodeWidth: 300,
  nodeHeight: 166,
  hidden: false,
}

function automaticPosition(index: number): { x: number; y: number } {
  return {
    x: 72 + (index % 3) * 610,
    y: 72 + Math.floor(index / 3) * 390,
  }
}

export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set, get) => ({
      sessions: [],
      layouts: {},
      selectedId: null,
      representation: 'terminal',
      viewport: { x: 40, y: 34, zoom: 0.9 },
      workspaceCwd: null,

      syncSessions: (sessions) => set((state) => {
        const layouts = { ...state.layouts }
        sessions.forEach((session, index) => {
          if (!layouts[session.id]) {
            layouts[session.id] = { ...automaticPosition(index), ...DEFAULT_LAYOUT }
          }
        })
        const selectedExists = sessions.some((session) => session.id === state.selectedId)
        return {
          sessions,
          layouts,
          selectedId: selectedExists ? state.selectedId : sessions[0]?.id ?? null,
        }
      }),

      addSession: (session, point) => set((state) => {
        const position = point || automaticPosition(state.sessions.length)
        return {
          sessions: [...state.sessions.filter((item) => item.id !== session.id), session],
          layouts: {
            ...state.layouts,
            [session.id]: { ...position, ...DEFAULT_LAYOUT },
          },
          selectedId: session.id,
        }
      }),

      updateSession: (session) => set((state) => ({
        sessions: state.sessions.map((item) => item.id === session.id ? session : item),
      })),

      removeSession: (id) => set((state) => {
        const layouts = { ...state.layouts }
        delete layouts[id]
        return {
          sessions: state.sessions.filter((session) => session.id !== id),
          layouts,
          selectedId: state.selectedId === id ? null : state.selectedId,
        }
      }),

      setSelected: (selectedId) => set({ selectedId }),
      setRepresentation: (representation) => set({ representation }),
      setViewport: (viewport) => set({ viewport }),

      moveSession: (id, x, y) => set((state) => ({
        layouts: {
          ...state.layouts,
          [id]: { ...state.layouts[id], x, y },
        },
      })),

      resizeSession: (id, mode, width, height) => set((state) => {
        const current = state.layouts[id]
        if (!current) return state
        const nextWidth = mode === 'terminal' ? Math.max(380, width) : Math.max(240, width)
        const nextHeight = mode === 'terminal' ? Math.max(220, height) : Math.max(142, height)
        return {
          layouts: {
            ...state.layouts,
            [id]: mode === 'terminal'
              ? { ...current, terminalWidth: nextWidth, terminalHeight: nextHeight }
              : {
                  ...current,
                  // x/y store the terminal top-left. Offset that anchor so a
                  // bottom-right node resize keeps the visible top-left fixed
                  // while preserving a shared center between representations.
                  x: current.x + (nextWidth - current.nodeWidth) / 2,
                  y: current.y + (nextHeight - current.nodeHeight) / 2,
                  nodeWidth: nextWidth,
                  nodeHeight: nextHeight,
                },
          },
        }
      }),

      setHidden: (id, hidden) => set((state) => ({
        layouts: {
          ...state.layouts,
          [id]: { ...state.layouts[id], hidden },
        },
        selectedId: hidden && state.selectedId === id ? null : state.selectedId,
      })),

      setWorkspaceCwd: (workspaceCwd) => set({ workspaceCwd }),
    }),
    {
      name: 'numen-workspace-v1',
      partialize: (state) => ({
        layouts: state.layouts,
        representation: state.representation,
        viewport: state.viewport,
        workspaceCwd: state.workspaceCwd,
      }),
      merge: (persisted, current) => ({
        ...current,
        ...(persisted as Partial<WorkspaceState>),
        sessions: [],
        selectedId: null,
      }),
    },
  ),
)

export function currentCardSize(layout: SessionLayout, mode: RepresentationMode): { width: number; height: number } {
  return mode === 'terminal'
    ? { width: layout.terminalWidth, height: layout.terminalHeight }
    : { width: layout.nodeWidth, height: layout.nodeHeight }
}

/** Keep the same visual center while changing representation density. */
export function currentCardPosition(layout: SessionLayout, mode: RepresentationMode): { x: number; y: number } {
  if (mode === 'terminal') return { x: layout.x, y: layout.y }
  return {
    x: layout.x + (layout.terminalWidth - layout.nodeWidth) / 2,
    y: layout.y + (layout.terminalHeight - layout.nodeHeight) / 2,
  }
}
