/**
 * A random source that always answers 0. A store given it names a new agent with the first free
 * name, which is the first of BroBot's own list (Ada, Ali, Amara…) and the next once that is taken,
 * so a test can say which name it expects. What the draw does with any other answer is
 * `agent-names-from-faker.test.ts`'s.
 */
export const theFirstFreeName = (): number => 0
