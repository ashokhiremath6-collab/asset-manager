import { test } from "node:test";
import assert from "node:assert/strict";
import { parallelHistoryReads } from "./parallel-history-reads";

test("overlaps independent reads, bounds concurrency and retains result order", async () => {
  let active = 0;
  let peak = 0;
  const gates: (() => void)[] = [];
  const started: number[] = [];
  const readers = Array.from({ length: 7 }, (_, index) => async () => {
    started.push(index);
    peak = Math.max(peak, ++active);
    await new Promise<void>(resolve => { gates[index] = resolve; });
    active--;
    return index;
  });
  const pending = parallelHistoryReads(readers, 3);
  assert.deepEqual(started, [0, 1, 2]);
  // Finish out of order and allow the next reader to start.
  for (const index of [2, 1, 0, 5, 4, 3, 6]) {
    gates[index]();
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.deepEqual(await pending, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(peak, 3);
});

test("does not publish partial histories or start queued reads after failure", async () => {
  let queuedStarted = false;
  let release!: () => void;
  const error = new Error("source unavailable");
  const pending = parallelHistoryReads([
    async () => { throw error; },
    async () => { await new Promise<void>(resolve => { release = resolve; }); return 2; },
    async () => { queuedStarted = true; return 3; },
  ], 2);
  await assert.rejects(pending, value => value === error);
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(queuedStarted, false);
});

test("preserves typed tuple values and handles empty histories", async () => {
  const result = await parallelHistoryReads([
    async () => ({ investments: [1], warnings: ["dated evidence"] }),
    async () => "INR",
    async () => null,
  ] as const);
  assert.deepEqual(result, [{ investments: [1], warnings: ["dated evidence"] }, "INR", null]);
  assert.deepEqual(await parallelHistoryReads([]), []);
  await assert.rejects(parallelHistoryReads([], 0), /positive integer/);
});
