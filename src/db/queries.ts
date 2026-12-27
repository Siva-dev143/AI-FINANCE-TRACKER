import { and, asc, desc, eq, gte, ilike, lte, or } from 'drizzle-orm';
import { db } from './index.ts';
import {
  aiInsights,
  budgets,
  categories,
  chatHistory,
  savingsGoals,
  transactions,
  users,
} from './schema.ts';
import {
  CATEGORY_COLORS,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
} from '../shared/financeConstants.ts';

export type DbUser = typeof users.$inferSelect;
export type DbTransaction = typeof transactions.$inferSelect;
export type DbBudget = typeof budgets.$inferSelect;
export type DbSavingsGoal = typeof savingsGoals.$inferSelect;
export type DbAiInsight = typeof aiInsights.$inferSelect;
export type DbChatMessage = typeof chatHistory.$inferSelect;

function wrapDbError(label: string, error: unknown): never {
  console.error(`Database error (${label}):`, error);
  throw new Error('Database query failed. Please try again later.', {
    cause: error,
  });
}

let defaultCategoriesEnsured = false;

export async function ensureDefaultCategories() {
  if (defaultCategoriesEnsured) return;
  try {
    const existing = await db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.isDefault, true))
      .limit(1);

    if (existing.length === 0) {
      const seedRows = [
        ...INCOME_CATEGORIES.map((name) => ({
          name,
          type: 'income',
          color: CATEGORY_COLORS[name] ?? '#12B76A',
          isDefault: true,
        })),
        ...EXPENSE_CATEGORIES.map((name) => ({
          name,
          type: 'expense',
          color: CATEGORY_COLORS[name] ?? '#64748B',
          isDefault: true,
        })),
      ];
      await db.insert(categories).values(seedRows);
    }
    defaultCategoriesEnsured = true;
  } catch (error) {
    console.error('Failed to ensure default categories:', error);
  }
}

export async function getOrCreateUser(
  uid: string,
  email: string,
  fullName: string,
): Promise<DbUser> {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        fullName: fullName || (email ? email.split('@')[0] : 'FinWise User'),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email, updatedAt: new Date() },
      })
      .returning();
    return result[0];
  } catch (error) {
    wrapDbError('getOrCreateUser', error);
  }
}

export async function updateUserProfile(
  userId: number,
  data: { fullName?: string; currency?: string; themePreference?: string },
): Promise<DbUser> {
  try {
    const result = await db
      .update(users)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();
    return result[0];
  } catch (error) {
    wrapDbError('updateUserProfile', error);
  }
}

export async function listCategoriesForUser(userId: number) {
  await ensureDefaultCategories();
  try {
    return await db
      .select()
      .from(categories)
      .where(or(eq(categories.isDefault, true), eq(categories.userId, userId)))
      .orderBy(asc(categories.type), asc(categories.name));
  } catch (error) {
    wrapDbError('listCategoriesForUser', error);
  }
}

export interface TransactionFilter {
  search?: string;
  type?: 'income' | 'expense';
  category?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
}

export async function listTransactions(
  userId: number,
  filters: TransactionFilter = {},
): Promise<DbTransaction[]> {
  try {
    const conditions = [eq(transactions.userId, userId)];

    if (filters.type) {
      conditions.push(eq(transactions.type, filters.type));
    }
    if (filters.category) {
      conditions.push(eq(transactions.category, filters.category));
    }
    if (filters.startDate) {
      conditions.push(gte(transactions.transactionDate, filters.startDate));
    }
    if (filters.endDate) {
      conditions.push(lte(transactions.transactionDate, filters.endDate));
    }
    if (filters.search && filters.search.trim().length > 0) {
      const pattern = `%${filters.search.trim()}%`;
      conditions.push(
        or(
          ilike(transactions.title, pattern),
          ilike(transactions.category, pattern),
          ilike(transactions.description, pattern),
        )!,
      );
    }

    const query = db
      .select()
      .from(transactions)
      .where(and(...conditions))
      .orderBy(desc(transactions.transactionDate), desc(transactions.id));

    if (filters.limit && filters.limit > 0) {
      return await query.limit(filters.limit);
    }
    return await query;
  } catch (error) {
    wrapDbError('listTransactions', error);
  }
}

export async function createTransaction(
  userId: number,
  input: {
    title: string;
    amount: number;
    type: 'income' | 'expense';
    category: string;
    description: string;
    transactionDate: string;
  },
): Promise<DbTransaction> {
  try {
    await ensureDefaultCategories();
    const matchedCat = await db
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(eq(categories.name, input.category), eq(categories.type, input.type)),
      )
      .limit(1);

    const [row] = await db
      .insert(transactions)
      .values({
        userId,
        categoryId: matchedCat[0]?.id ?? null,
        title: input.title,
        amount: input.amount.toFixed(2),
        type: input.type,
        category: input.category,
        description: input.description,
        transactionDate: input.transactionDate,
      })
      .returning();
    return row;
  } catch (error) {
    wrapDbError('createTransaction', error);
  }
}

export async function updateTransaction(
  userId: number,
  id: number,
  input: {
    title?: string;
    amount?: number;
    type?: 'income' | 'expense';
    category?: string;
    description?: string;
    transactionDate?: string;
  },
): Promise<DbTransaction | null> {
  try {
    const updateValues: Partial<typeof transactions.$inferInsert> = {};
    if (input.title !== undefined) updateValues.title = input.title;
    if (input.amount !== undefined) updateValues.amount = input.amount.toFixed(2);
    if (input.type !== undefined) updateValues.type = input.type;
    if (input.category !== undefined) updateValues.category = input.category;
    if (input.description !== undefined) updateValues.description = input.description;
    if (input.transactionDate !== undefined) {
      updateValues.transactionDate = input.transactionDate;
    }

    const [row] = await db
      .update(transactions)
      .set(updateValues)
      .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
      .returning();
    return row ?? null;
  } catch (error) {
    wrapDbError('updateTransaction', error);
  }
}

export async function deleteTransaction(userId: number, id: number): Promise<boolean> {
  try {
    const rows = await db
      .delete(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
      .returning({ id: transactions.id });
    return rows.length > 0;
  } catch (error) {
    wrapDbError('deleteTransaction', error);
  }
}

export async function listBudgets(
  userId: number,
  month?: string,
): Promise<DbBudget[]> {
  try {
    const conditions = [eq(budgets.userId, userId)];
    if (month) conditions.push(eq(budgets.month, month));
    return await db
      .select()
      .from(budgets)
      .where(and(...conditions))
      .orderBy(asc(budgets.category));
  } catch (error) {
    wrapDbError('listBudgets', error);
  }
}

export async function upsertBudget(
  userId: number,
  input: { month: string; category: string; amount: number },
): Promise<DbBudget> {
  try {
    const [row] = await db
      .insert(budgets)
      .values({
        userId,
        month: input.month,
        category: input.category,
        amount: input.amount.toFixed(2),
      })
      .onConflictDoUpdate({
        target: [budgets.userId, budgets.month, budgets.category],
        set: {
          amount: input.amount.toFixed(2),
          updatedAt: new Date(),
        },
      })
      .returning();
    return row;
  } catch (error) {
    wrapDbError('upsertBudget', error);
  }
}

export async function updateBudget(
  userId: number,
  id: number,
  input: { amount?: number; category?: string; month?: string },
): Promise<DbBudget | null> {
  try {
    const updateValues: Partial<typeof budgets.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.amount !== undefined) updateValues.amount = input.amount.toFixed(2);
    if (input.category !== undefined) updateValues.category = input.category;
    if (input.month !== undefined) updateValues.month = input.month;

    const [row] = await db
      .update(budgets)
      .set(updateValues)
      .where(and(eq(budgets.id, id), eq(budgets.userId, userId)))
      .returning();
    return row ?? null;
  } catch (error) {
    wrapDbError('updateBudget', error);
  }
}

export async function deleteBudget(userId: number, id: number): Promise<boolean> {
  try {
    const rows = await db
      .delete(budgets)
      .where(and(eq(budgets.id, id), eq(budgets.userId, userId)))
      .returning({ id: budgets.id });
    return rows.length > 0;
  } catch (error) {
    wrapDbError('deleteBudget', error);
  }
}

export async function listSavingsGoals(userId: number): Promise<DbSavingsGoal[]> {
  try {
    return await db
      .select()
      .from(savingsGoals)
      .where(eq(savingsGoals.userId, userId))
      .orderBy(asc(savingsGoals.targetDate), desc(savingsGoals.id));
  } catch (error) {
    wrapDbError('listSavingsGoals', error);
  }
}

export async function createSavingsGoal(
  userId: number,
  input: {
    title: string;
    targetAmount: number;
    currentAmount: number;
    targetDate: string;
    notes: string;
  },
): Promise<DbSavingsGoal> {
  try {
    const [row] = await db
      .insert(savingsGoals)
      .values({
        userId,
        title: input.title,
        targetAmount: input.targetAmount.toFixed(2),
        currentAmount: input.currentAmount.toFixed(2),
        targetDate: input.targetDate,
        notes: input.notes,
      })
      .returning();
    return row;
  } catch (error) {
    wrapDbError('createSavingsGoal', error);
  }
}

export async function updateSavingsGoal(
  userId: number,
  id: number,
  input: {
    title?: string;
    targetAmount?: number;
    currentAmount?: number;
    targetDate?: string;
    notes?: string;
  },
): Promise<DbSavingsGoal | null> {
  try {
    const updateValues: Partial<typeof savingsGoals.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.title !== undefined) updateValues.title = input.title;
    if (input.targetAmount !== undefined) {
      updateValues.targetAmount = input.targetAmount.toFixed(2);
    }
    if (input.currentAmount !== undefined) {
      updateValues.currentAmount = input.currentAmount.toFixed(2);
    }
    if (input.targetDate !== undefined) updateValues.targetDate = input.targetDate;
    if (input.notes !== undefined) updateValues.notes = input.notes;

    const [row] = await db
      .update(savingsGoals)
      .set(updateValues)
      .where(and(eq(savingsGoals.id, id), eq(savingsGoals.userId, userId)))
      .returning();
    return row ?? null;
  } catch (error) {
    wrapDbError('updateSavingsGoal', error);
  }
}

export async function deleteSavingsGoal(userId: number, id: number): Promise<boolean> {
  try {
    const rows = await db
      .delete(savingsGoals)
      .where(and(eq(savingsGoals.id, id), eq(savingsGoals.userId, userId)))
      .returning({ id: savingsGoals.id });
    return rows.length > 0;
  } catch (error) {
    wrapDbError('deleteSavingsGoal', error);
  }
}

export async function listAiInsights(
  userId: number,
  month?: string,
): Promise<DbAiInsight[]> {
  try {
    const conditions = [eq(aiInsights.userId, userId)];
    if (month) conditions.push(eq(aiInsights.month, month));
    return await db
      .select()
      .from(aiInsights)
      .where(and(...conditions))
      .orderBy(desc(aiInsights.createdAt), desc(aiInsights.id));
  } catch (error) {
    wrapDbError('listAiInsights', error);
  }
}

export async function replaceAiInsightsForMonth(
  userId: number,
  month: string,
  items: Array<{
    title: string;
    summary: string;
    severity: 'positive' | 'neutral' | 'warning' | 'alert';
    category: string;
    metricLabel: string;
  }>,
): Promise<DbAiInsight[]> {
  try {
    await db
      .delete(aiInsights)
      .where(and(eq(aiInsights.userId, userId), eq(aiInsights.month, month)));
    if (items.length === 0) return [];
    return await db
      .insert(aiInsights)
      .values(
        items.map((item) => ({
          userId,
          month,
          title: item.title,
          summary: item.summary,
          severity: item.severity,
          category: item.category,
          metricLabel: item.metricLabel,
        })),
      )
      .returning();
  } catch (error) {
    wrapDbError('replaceAiInsightsForMonth', error);
  }
}

export async function listChatHistory(userId: number, limit = 60): Promise<DbChatMessage[]> {
  try {
    const rows = await db
      .select()
      .from(chatHistory)
      .where(eq(chatHistory.userId, userId))
      .orderBy(desc(chatHistory.createdAt), desc(chatHistory.id))
      .limit(limit);
    return rows.reverse();
  } catch (error) {
    wrapDbError('listChatHistory', error);
  }
}

export async function appendChatMessage(
  userId: number,
  role: 'user' | 'assistant',
  content: string,
): Promise<DbChatMessage> {
  try {
    const [row] = await db
      .insert(chatHistory)
      .values({ userId, role, content })
      .returning();
    return row;
  } catch (error) {
    wrapDbError('appendChatMessage', error);
  }
}

export async function clearChatHistory(userId: number): Promise<void> {
  try {
    await db.delete(chatHistory).where(eq(chatHistory.userId, userId));
  } catch (error) {
    wrapDbError('clearChatHistory', error);
  }
}

export async function deleteAllUserData(userId: number): Promise<void> {
  try {
    await db.delete(transactions).where(eq(transactions.userId, userId));
    await db.delete(budgets).where(eq(budgets.userId, userId));
    await db.delete(savingsGoals).where(eq(savingsGoals.userId, userId));
    await db.delete(aiInsights).where(eq(aiInsights.userId, userId));
    await db.delete(chatHistory).where(eq(chatHistory.userId, userId));
  } catch (error) {
    wrapDbError('deleteAllUserData', error);
  }
}

export async function seedSampleDataForUser(userId: number): Promise<{ insertedTransactions: number }> {
  try {
    await ensureDefaultCategories();
    const existing = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.userId, userId))
      .limit(1);

    if (existing.length > 0) {
      return { insertedTransactions: 0 };
    }

    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const makeDate = (monthsAgo: number, day: number) => {
      const d = new Date(now.getFullYear(), now.getMonth() - monthsAgo, Math.min(day, 28));
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
    const makeMonth = (monthsAgo: number) => {
      const d = new Date(now.getFullYear(), now.getMonth() - monthsAgo, 1);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    };

    const rows: Array<typeof transactions.$inferInsert> = [];
    for (let m = 5; m >= 0; m--) {
      rows.push(
        { userId, title: 'Monthly Salary', amount: '78000.00', type: 'income', category: 'Salary', description: 'Primary employment credit', transactionDate: makeDate(m, 1) },
        { userId, title: 'Apartment Rent', amount: '18500.00', type: 'expense', category: 'Rent', description: 'Monthly lease payment', transactionDate: makeDate(m, 3) },
        { userId, title: 'Electricity & Internet', amount: String((3100 + m * 120).toFixed(2)), type: 'expense', category: 'Bills', description: 'Utility and fiber broadband', transactionDate: makeDate(m, 6) },
        { userId, title: 'Groceries & Dining', amount: String((9200 + (5 - m) * 580).toFixed(2)), type: 'expense', category: 'Food', description: 'Weekly supermarkets and cafés', transactionDate: makeDate(m, 11) },
        { userId, title: 'Metro & Fuel Pass', amount: String((3400 + (m % 3) * 350).toFixed(2)), type: 'expense', category: 'Transportation', description: 'Commute and transit', transactionDate: makeDate(m, 14) },
        { userId, title: 'Online Course & Books', amount: String((m % 2 === 0 ? 2800 : 1600).toFixed(2)), type: 'expense', category: 'Education', description: 'Skill development materials', transactionDate: makeDate(m, 17) },
        { userId, title: 'Pharmacy & Checkup', amount: String((m === 2 ? 4200 : 1200).toFixed(2)), type: 'expense', category: 'Healthcare', description: 'Health essentials', transactionDate: makeDate(m, 19) },
        { userId, title: 'Retail & Apparel', amount: String((4100 + (5 - m) * 650).toFixed(2)), type: 'expense', category: 'Shopping', description: 'Personal shopping', transactionDate: makeDate(m, 22) },
        { userId, title: 'Streaming & Cinema', amount: '1950.00', type: 'expense', category: 'Entertainment', description: 'Monthly entertainment subscriptions', transactionDate: makeDate(m, 24) },
      );
      if (m % 2 === 0) {
        rows.push({
          userId,
          title: 'UI Consulting Sprint',
          amount: String((14500 + (5 - m) * 1200).toFixed(2)),
          type: 'income',
          category: 'Freelancing',
          description: 'Independent client project',
          transactionDate: makeDate(m, 15),
        });
      }
      if (m === 1 || m === 4) {
        rows.push({
          userId,
          title: 'Weekend Rail Trip',
          amount: '5800.00',
          type: 'expense',
          category: 'Travel',
          description: 'Train tickets and hotel stay',
          transactionDate: makeDate(m, 26),
        });
      }
      if (m === 0) {
        rows.push({
          userId,
          title: 'Dividend Distribution',
          amount: '4200.00',
          type: 'income',
          category: 'Investments',
          description: 'Quarterly index fund dividend',
          transactionDate: makeDate(0, Math.max(2, Math.min(now.getDate(), 25))),
        });
      }
    }

    await db.insert(transactions).values(rows);

    const currentMonth = makeMonth(0);
    await db
      .insert(budgets)
      .values([
        { userId, month: currentMonth, category: 'Overall', amount: '55000.00' },
        { userId, month: currentMonth, category: 'Food', amount: '11000.00' },
        { userId, month: currentMonth, category: 'Shopping', amount: '6500.00' },
        { userId, month: currentMonth, category: 'Transportation', amount: '5000.00' },
        { userId, month: currentMonth, category: 'Bills', amount: '4000.00' },
        { userId, month: currentMonth, category: 'Entertainment', amount: '2500.00' },
      ])
      .onConflictDoNothing();

    await db.insert(savingsGoals).values([
      {
        userId,
        title: 'Buy a Laptop',
        targetAmount: '60000.00',
        currentAmount: '20000.00',
        targetDate: `${now.getFullYear() + 1}-06-30`,
        notes: 'Workstation upgrade for software development',
      },
      {
        userId,
        title: 'Emergency Reserve',
        targetAmount: '150000.00',
        currentAmount: '82500.00',
        targetDate: `${now.getFullYear() + 1}-12-31`,
        notes: 'Six months of essential living expenses',
      },
      {
        userId,
        title: 'Annual Family Trip',
        targetAmount: '45000.00',
        currentAmount: '31000.00',
        targetDate: `${now.getFullYear() + 1}-04-15`,
        notes: 'Flights and accommodation fund',
      },
    ]);

    return { insertedTransactions: rows.length };
  } catch (error) {
    wrapDbError('seedSampleDataForUser', error);
  }
}
