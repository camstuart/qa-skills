# Tool outcomes

Classify every inventory, detection, and fallback command before running it:

- **Unavailable tool:** use only the concern's documented fallback. Record the
  missing tool and confidence downgrade in `tools` and Notes. Without a usable
  fallback, transition the concern to `error` with exact recovery and stop.
- **Tool findings:** parse the documented findings exit as candidates and judge
  them in context. A tool exit never determines the verdict by itself.
- **Execution error:** a spawn failure, timeout, signal, invalid arguments,
  unreadable configuration, malformed output, or undocumented exit transitions
  the concern to `error`. Store the command-independent cause and exact recovery,
  write no report, and stop.

Run installed executables directly. Package-runner forms that can download a
missing package are outside this workflow.
