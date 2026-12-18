import type { AccessTokenPayload } from '../lib/jwt.js';
import type { ProjectRole } from '../modules/projects/projects.service.js';

declare global {
  namespace Express {
    interface Request {
      account?: AccessTokenPayload;
      projectId?: string;
      projectRole?: ProjectRole;
    }
  }
}

export {};
