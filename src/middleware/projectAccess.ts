import type { NextFunction, Request, Response } from 'express';
import { forbidden, notFound } from '../lib/errors.js';
import { uuidParam } from '../lib/validate.js';
import { findMembership, type ProjectRole } from '../modules/projects/projects.service.js';

// Loads the caller's membership for :projectId once, then checks the role on later calls.
export function requireProjectRole(...roles: ProjectRole[]) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    if (!req.projectRole) {
      const projectId = uuidParam.safeParse(req.params.projectId);
      if (!projectId.success) throw notFound('Project not found');

      const membership = await findMembership(projectId.data, req.account!.sub);
      if (!membership) throw notFound('Project not found');

      req.projectId = projectId.data;
      req.projectRole = membership.role;
    }

    if (roles.length && !roles.includes(req.projectRole)) throw forbidden('Only the project owner can do this');
    next();
  };
}
