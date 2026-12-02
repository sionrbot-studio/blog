import { EmailMessage } from 'cloudflare:email';
import { handleContactRequest, type ContactWorkerEnv } from './handler';

export interface WorkerEnv extends ContactWorkerEnv {
  CONTACT_EMAIL: {
    send(message: EmailMessage): Promise<void>;
  };
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleContactRequest(request, env, async ({ from, to, raw }) => {
      await env.CONTACT_EMAIL.send(new EmailMessage(from, to, raw));
    });
  },
};
