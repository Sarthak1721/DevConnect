import { TransactionRollbackError } from 'drizzle-orm';
import { db, type Transaction } from './client';

/**
 * Runs `work` in one transaction. When it returns undefined, everything it did is undone: a post
 * that can't be saved leaves the image it had claimed on the list, still usable.
 */
export async function allOrNothing<T>(
  work: (tx: Transaction) => Promise<T | undefined>,
): Promise<T | undefined> {
  try {
    return await db.transaction(async (tx) => {
      const result = await work(tx);
      if (result === undefined) tx.rollback(); // throws TransactionRollbackError
      return result;
    });
  } catch (error) {
    if (error instanceof TransactionRollbackError) return undefined;
    throw error;
  }
}
