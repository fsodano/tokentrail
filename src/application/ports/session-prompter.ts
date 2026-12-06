// Port: send a prompt into an existing agent session. Lets the AGENTS.md
// patch loop work from the web UI without the user typing a command.

export interface SessionPrompter {
  prompt(sessionID: string, text: string, delivery?: "steer" | "queue"): Promise<void>
}
