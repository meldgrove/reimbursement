import { closeSync, fsyncSync, openSync, renameSync } from "node:fs";
import { writeAll } from "./write-all";

/** Writes `content` to `target` durably and atomically, through `<target without extension>.tmp`. */
export function writeDurably(target: string, content: Uint8Array) {
  const temporary = target.replace(/\.[^./]+$/, "") + ".tmp";
  const fd = openSync(temporary, "w", 0o600);
  try {
    writeAll(fd, content);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, target);
}
