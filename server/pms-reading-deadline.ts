export async function runPmsReadWithDeadline<T>(
  read: (signal: AbortSignal) => Promise<T>,
  budgetMs = 90_000,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error("Statement reading timed out. Nothing was saved. Retry the same file once.");
      error.name = "TimeoutError";
      controller.abort(error);
      reject(error);
    }, budgetMs);
  });
  try {
    return await Promise.race([read(controller.signal), timeout]);
  } finally {
    clearTimeout(timer!);
  }
}
