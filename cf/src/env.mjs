/**
 * Environment bridge for the Worker build.
 *
 * On Node, configuration comes from process.env. A Worker has no process.env at
 * module scope; bindings live on the `env` object exported by
 * `cloudflare:workers`, which *is* available while modules evaluate.
 *
 * Import this module before anything from meteorpay-api so config.js sees the
 * real values. Node ignores it entirely.
 */
import { env } from "cloudflare:workers";

globalThis.__MP_ENV__ = env;
