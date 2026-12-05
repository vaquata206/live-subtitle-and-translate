import { z } from 'zod';

const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  });

export const AccountTimezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((timezone) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: timezone });
      return true;
    } catch {
      return false;
    }
  });

export const AccountTimezoneUpdateSchema = z.object({ timezone: AccountTimezoneSchema });

export const UsageMetricsQuerySchema = z
  .object({
    scope: z.enum(['own', 'all']).default('own'),
    startDate: calendarDate.optional(),
    endDate: calendarDate.optional(),
  })
  .refine(({ startDate, endDate }) => Boolean(startDate) === Boolean(endDate), {
    message: 'startDate and endDate must be provided together',
  })
  .refine(({ startDate, endDate }) => !startDate || !endDate || startDate <= endDate, {
    message: 'startDate must be on or before endDate',
  });
