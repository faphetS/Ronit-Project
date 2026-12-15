// Meta delivers each message as its own webhook request, so one person's "אומן" and the phone
// number she sends a second later can be in flight together. Each would read the same state and
// act on it: a lost number, or two Monday rows. Running one sender's work one at a time makes the
// second message see what the first one saved.
const tails = new Map<string, Promise<unknown>>();

export function runForSender<T>(senderId: string, task: () => Promise<T>): Promise<T> {
  const previous = tails.get(senderId) ?? Promise.resolve();
  // A failed earlier task must not stop this one, so only its settling matters.
  const run = previous.then(task, task);
  const tail = run.catch(() => undefined);
  tails.set(senderId, tail);
  void tail.then(() => {
    if (tails.get(senderId) === tail) tails.delete(senderId);
  });
  return run;
}
