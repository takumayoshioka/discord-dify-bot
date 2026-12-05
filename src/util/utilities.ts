export class InternalError extends Error { }

/** Delay asynchronous work for the given number of milliseconds. */
export const sleep = async (ms: number) => {
  await new Promise(res => setTimeout(res, ms))
}

/** Adapt an async callback for a void-returning listener and log rejected promises. */
export const detachVoidPromise = <Args extends unknown[]>(
  callback: (...args: Args) => Promise<void>
) => {
  return (...args: Args) => {
    callback(...args).catch((err) => { console.error(err) })
  }
}