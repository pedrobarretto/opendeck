export const COLUMNS = 5
export const ROWS = 3

/** The deck app counts rows from the bottom, in events and in profiles. Everything of ours counts keys from the top left. */
export const coordinatesOf = (index: number) => ({ column: index % COLUMNS, row: ROWS - 1 - Math.floor(index / COLUMNS) })
