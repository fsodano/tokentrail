# Token efficiency

Cap identical retries at three: after that, read the last output and change the command or stop, never re-run the same shell call in a loop.
Poll external services with a single bounded wait (fixed attempts or state change) and report the outcome, instead of repeating health checks back-to-back.
Apply config, tool-schema, and instruction edits in one batch at session start and keep them stable mid-session, since any change invalidates the prompt cache.
