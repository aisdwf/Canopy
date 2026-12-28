/** Why a conditional parent write (`ifParentWorkspace`) refused: the workspace moved after the caller read it. */
export const LINEAGE_PARENT_CHANGED = 'lineage_parent_changed'
export const EXPECT_NO_PARENT = 'no-parent'

export function assertLineageParent(actual: string | null, expected: string): void {
  if ((actual ?? EXPECT_NO_PARENT) !== expected) {
    throw new Error(`${LINEAGE_PARENT_CHANGED}: the workspace was moved since.`)
  }
}
