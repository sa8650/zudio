import { Hono } from "hono";
import type { AppEnv } from "../../env";
import { consoleCatalog } from "./catalog";
import { consoleDashboard } from "./dashboard";
import { consoleMarketing } from "./marketing";
import { consoleOrders } from "./orders";
import { consolePeople } from "./people";
import { consoleSettings } from "./settings";

/** The one management console. Every route here is behind the staff check in app.ts, then names its own permission. */
export const consoleRouter = new Hono<AppEnv>();
consoleRouter.route("/", consoleDashboard);
consoleRouter.route("/", consoleCatalog);
consoleRouter.route("/", consoleOrders);
consoleRouter.route("/", consolePeople);
consoleRouter.route("/", consoleMarketing);
consoleRouter.route("/", consoleSettings);
