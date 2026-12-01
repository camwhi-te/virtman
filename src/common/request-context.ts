import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

/** Who is calling, available anywhere in the request's async chain (e.g. the log_* writers). */
export interface RequestContext {
  ip?: string;
  userAgent?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export const requestContext = {
  /** The current request's context, or an empty one outside a request (jobs, tests). */
  get(): RequestContext {
    return storage.getStore() ?? {};
  },
  run<R>(context: RequestContext, fn: () => R): R {
    return storage.run(context, fn);
  },
};

export function requestContextMiddleware(req: Request, _res: Response, next: NextFunction) {
  requestContext.run(
    { ip: req.ip, userAgent: req.headers['user-agent']?.slice(0, 512) },
    next,
  );
}
