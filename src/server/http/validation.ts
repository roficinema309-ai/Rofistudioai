/** Request validation helpers built on zod. All input crosses this boundary. */
import { z } from 'zod';
import { badRequest } from './errors.js';

export const uuid = z.string().uuid();
export const locale = z.enum(['ar', 'en']);

export function details(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({ path: issue.path.join('.') || '(root)', message: issue.message }));
}

export function parse<T extends z.ZodType>(schema: T, value: unknown, what = 'request'): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw badRequest('VALIDATION_ERROR', `The ${what} is invalid.`, details(result.error));
  }
  return result.data as z.infer<T>;
}

export const pagination = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

export const email = z
  .string()
  .trim()
  .min(3)
  .max(254)
  .email('Enter a valid email address.')
  .transform((value) => value.toLowerCase());

export const password = z.string().min(10).max(200);
