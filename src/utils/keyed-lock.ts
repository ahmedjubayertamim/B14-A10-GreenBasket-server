const queues = new Map<string, Promise<void>>();

/**
 * Serializes async work per key inside a single Node process.
 * This is an in-process optimization only; cross-process category delete vs.
 * product assignment safety is enforced by `category_guards` atomic updates.
 */
export const runExclusive = async <T>(
  key: string,
  task: () => Promise<T>
): Promise<T> => {
  const previous = queues.get(key) ?? Promise.resolve();

  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });

  queues.set(key, current);

  await previous;

  try {
    return await task();
  } finally {
    release();

    if (queues.get(key) === current) {
      queues.delete(key);
    }
  }
};
