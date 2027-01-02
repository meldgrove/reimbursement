import { lazyRouteComponent } from "@tanstack/react-router";
import type * as staffPages from "./staff-pages";

/**
 * A page of the staff's side as a route's component. Participants never load
 * these pages, which are more than half of the app's code. They come as one
 * file: whoever opens one has them all, so moving between them waits for nothing.
 */
export const staffPage = (name: keyof typeof staffPages) =>
  lazyRouteComponent(() => import("./staff-pages"), name);
