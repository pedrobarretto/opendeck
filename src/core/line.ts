/** Runs async work one piece at a time, in the order it was asked for. A failure does not hold up the next one. */
export const createLine = () => {
  let last: Promise<unknown> = Promise.resolve()
  return <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(work, work)
    last = mine
    return mine
  }
}
