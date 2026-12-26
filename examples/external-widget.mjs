#!/usr/bin/env node
// An external widget with made-up data: an imaginary queue.
const [, , command, input] = process.argv

if (command === 'action') {
  // `{ "do": "run", "action": "send", "input": "retry" }` arrives here.
  if (input !== 'retry') process.exit(1)
} else {
  const waiting = 12
  const failed = 3
  console.log(
    JSON.stringify({
      view: { label: 'Queue', value: String(waiting), detail: `${failed} failed`, icon: 'list', tone: failed > 0 ? 'warn' : 'neutral' },
      page: [
        { view: { label: 'Waiting', value: String(waiting) } },
        { view: { label: 'Failed', value: String(failed), tone: 'bad' } },
        { view: { label: 'Retry', icon: 'play' }, tap: { do: 'run', action: 'send', input: 'retry' } },
      ],
    }),
  )
}
