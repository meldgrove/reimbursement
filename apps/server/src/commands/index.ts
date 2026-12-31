/**
 * Every command module; importing one registers its commands (registry.ts).
 */
import "./basics";
import "./back-office";
import "./rotate-secrets";
import "./settings";

export { CommandError, COMMANDS, option, registerCommand, UsageError, type Command } from "./registry";
