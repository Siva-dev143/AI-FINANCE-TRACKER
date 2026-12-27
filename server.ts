import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  appendChatMessage,
  clearChatHistory,
  createSavingsGoal,
  createTransaction,
  deleteAllUserData,
  deleteBudget,
  deleteSavingsGoal,
  deleteTransaction,
  listAiInsights,
  listBudgets,
  listCategoriesForUser,
  listChatHistory,
  listSavingsGoals,
  listTransactions,
  replaceAiInsightsForMonth,
  seedSampleDataForUser,
  updateBudget,
  updateSavingsGoal,
  updateTransaction,
  updateUserProfile,
  upsertBudget,
} from './src/db/queries.ts';
import {
  buildDeterministicInsights,
  buildFinancialContextForAi,
  buildTrackContextForAi,
  computeAnalytics,
  computeBudgetProgress,
  computeDashboardSummary,
  computeExpensePredictions,
  computeFinanceTrackReport,
} from './src/services/financeStats.ts';
import {
  generateAiSpendingInsights,
  generateFinanceTrackAnalysis,
  generateFinancialChatReply,
} from './src/services/geminiService.ts';
import {
  escapeCsvCell,
  EXPENSE_CATEGORIES,
  getCurrentMonth,
  INCOME_CATEGORIES,
} from './src/shared/financeConstants.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '1mb' }));

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
const monthRegex = /^\d{4}-\d{2}$/;

const transactionCreateSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(120),
  amount: z.coerce.number().positive('Amount must be greater than zero').max(1000000000),
  type: z.enum(['income', 'expense']),
  category: z.string().trim().min(1, 'Category is required').max(50),
  description: z.string().trim().max(400).optional().default(''),
  transactionDate: z.string().regex(dateRegex, 'Use YYYY-MM-DD date format'),
});

const transactionUpdateSchema = transactionCreateSchema.partial();

const budgetCreateSchema = z.object({
  month: z.string().regex(monthRegex, 'Use YYYY-MM month format'),
  category: z.string().trim().min(1, 'Category is required').max(50),
  amount: z.coerce.number().positive('Budget amount must be positive').max(1000000000),
});

const budgetUpdateSchema = budgetCreateSchema.partial();

const savingsCreateSchema = z.object({
  title: z.string().trim().min(1, 'Goal title is required').max(120),
  targetAmount: z.coerce.number().positive('Target amount must be positive').max(1000000000),
  currentAmount: z.coerce.number().min(0, 'Current savings cannot be negative').max(1000000000).default(0),
  targetDate: z.string().regex(dateRegex, 'Use YYYY-MM-DD date format'),
  notes: z.string().trim().max(400).optional().default(''),
});

const savingsUpdateSchema = savingsCreateSchema.partial();

const profileUpdateSchema = z.object({
  fullName: z.string().trim().min(1).max(100).optional(),
  currency: z.enum(['INR', 'USD', 'EUR', 'GBP']).optional(),
  themePreference: z.enum(['light', 'dark']).optional(),
});

const chatSchema = z.object({
  message: z.string().trim().min(1, 'Message cannot be empty').max(1000),
  month: z.string().regex(monthRegex).optional(),
});

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function handleRouteError(res: Response, label: string, err: unknown) {
  console.error(`${label}:`, err);
  const message =
    err instanceof Error ? err.message : 'An unexpected server error occurred.';
  const status = message.includes('GEMINI_API_KEY') ? 503 : 500;
  res.status(status).json({ error: message });
}

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok' });
});

// Auth profile
app.get('/api/auth/profile', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const u = req.dbUser!;
    res.json({
      user: {
        id: u.id,
        uid: u.uid,
        email: u.email,
        fullName: u.fullName,
        currency: u.currency,
        themePreference: u.themePreference,
        createdAt: u.createdAt,
      },
    });
  } catch (err) {
    handleRouteError(res, 'GET /api/auth/profile', err);
  }
});

app.put('/api/auth/profile', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid profile data' });
      return;
    }
    const updated = await updateUserProfile(req.dbUser!.id, parsed.data);
    res.json({
      user: {
        id: updated.id,
        uid: updated.uid,
        email: updated.email,
        fullName: updated.fullName,
        currency: updated.currency,
        themePreference: updated.themePreference,
        createdAt: updated.createdAt,
      },
    });
  } catch (err) {
    handleRouteError(res, 'PUT /api/auth/profile', err);
  }
});

// Categories
app.get('/api/categories', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const rows = await listCategoriesForUser(req.dbUser!.id);
    res.json({
      categories: rows,
      income: INCOME_CATEGORIES,
      expense: EXPENSE_CATEGORIES,
    });
  } catch (err) {
    handleRouteError(res, 'GET /api/categories', err);
  }
});

// Transactions CRUD
app.get('/api/transactions', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const q = req.query;
    const type =
      q['type'] === 'income' || q['type'] === 'expense' ? q['type'] : undefined;
    const search = typeof q['search'] === 'string' ? q['search'] : undefined;
    const category =
      typeof q['category'] === 'string' && q['category'] !== 'All'
        ? q['category']
        : undefined;
    const startDate =
      typeof q['startDate'] === 'string' && dateRegex.test(q['startDate'])
        ? q['startDate']
        : undefined;
    const endDate =
      typeof q['endDate'] === 'string' && dateRegex.test(q['endDate'])
        ? q['endDate']
        : undefined;

    const rows = await listTransactions(req.dbUser!.id, {
      search,
      type,
      category,
      startDate,
      endDate,
    });
    res.json({
      transactions: rows.map((r) => ({ ...r, amount: Number(r.amount) })),
    });
  } catch (err) {
    handleRouteError(res, 'GET /api/transactions', err);
  }
});

app.post('/api/transactions', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = transactionCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid transaction' });
      return;
    }
    const row = await createTransaction(req.dbUser!.id, parsed.data);
    res.status(201).json({ transaction: { ...row, amount: Number(row.amount) } });
  } catch (err) {
    handleRouteError(res, 'POST /api/transactions', err);
  }
});

app.put('/api/transactions/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseId(req.params['id'] ?? '');
    if (!id) {
      res.status(400).json({ error: 'Invalid transaction ID' });
      return;
    }
    const parsed = transactionUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid transaction' });
      return;
    }
    const row = await updateTransaction(req.dbUser!.id, id, parsed.data);
    if (!row) {
      res.status(404).json({ error: 'Transaction not found' });
      return;
    }
    res.json({ transaction: { ...row, amount: Number(row.amount) } });
  } catch (err) {
    handleRouteError(res, 'PUT /api/transactions/:id', err);
  }
});

app.delete('/api/transactions/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseId(req.params['id'] ?? '');
    if (!id) {
      res.status(400).json({ error: 'Invalid transaction ID' });
      return;
    }
    const deleted = await deleteTransaction(req.dbUser!.id, id);
    if (!deleted) {
      res.status(404).json({ error: 'Transaction not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    handleRouteError(res, 'DELETE /api/transactions/:id', err);
  }
});

// Dashboard Summary & Analytics
app.get('/api/dashboard/summary', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const rawMonth = req.query['month'];
    const month =
      typeof rawMonth === 'string' && monthRegex.test(rawMonth)
        ? rawMonth
        : getCurrentMonth();

    const userId = req.dbUser!.id;
    const [allTx, budgetRows, goals, storedInsights] = await Promise.all([
      listTransactions(userId),
      listBudgets(userId, month),
      listSavingsGoals(userId),
      listAiInsights(userId, month),
    ]);

    const summary = computeDashboardSummary(month, allTx, budgetRows, goals);
    const insights =
      storedInsights.length > 0
        ? storedInsights
        : buildDeterministicInsights(month, req.dbUser!.currency, summary);

    res.json({ ...summary, insights });
  } catch (err) {
    handleRouteError(res, 'GET /api/dashboard/summary', err);
  }
});

app.get('/api/dashboard/analytics', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const startDate =
      typeof req.query['startDate'] === 'string' && dateRegex.test(req.query['startDate'])
        ? req.query['startDate']
        : undefined;
    const endDate =
      typeof req.query['endDate'] === 'string' && dateRegex.test(req.query['endDate'])
        ? req.query['endDate']
        : undefined;

    const allTx = await listTransactions(req.dbUser!.id);
    const analytics = computeAnalytics(allTx, startDate, endDate);
    res.json(analytics);
  } catch (err) {
    handleRouteError(res, 'GET /api/dashboard/analytics', err);
  }
});

// Budgets CRUD
app.get('/api/budgets', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const rawMonth = req.query['month'];
    const month =
      typeof rawMonth === 'string' && monthRegex.test(rawMonth)
        ? rawMonth
        : getCurrentMonth();
    const userId = req.dbUser!.id;
    const [budgetRows, allTx] = await Promise.all([
      listBudgets(userId, month),
      listTransactions(userId),
    ]);
    const budgetsWithProgress = computeBudgetProgress(month, budgetRows, allTx);
    res.json({ month, budgets: budgetsWithProgress });
  } catch (err) {
    handleRouteError(res, 'GET /api/budgets', err);
  }
});

app.post('/api/budgets', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = budgetCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid budget data' });
      return;
    }
    const row = await upsertBudget(req.dbUser!.id, parsed.data);
    res.status(201).json({ budget: { ...row, amount: Number(row.amount) } });
  } catch (err) {
    handleRouteError(res, 'POST /api/budgets', err);
  }
});

app.put('/api/budgets/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseId(req.params['id'] ?? '');
    if (!id) {
      res.status(400).json({ error: 'Invalid budget ID' });
      return;
    }
    const parsed = budgetUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid budget data' });
      return;
    }
    const row = await updateBudget(req.dbUser!.id, id, parsed.data);
    if (!row) {
      res.status(404).json({ error: 'Budget not found' });
      return;
    }
    res.json({ budget: { ...row, amount: Number(row.amount) } });
  } catch (err) {
    handleRouteError(res, 'PUT /api/budgets/:id', err);
  }
});

app.delete('/api/budgets/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseId(req.params['id'] ?? '');
    if (!id) {
      res.status(400).json({ error: 'Invalid budget ID' });
      return;
    }
    const deleted = await deleteBudget(req.dbUser!.id, id);
    if (!deleted) {
      res.status(404).json({ error: 'Budget not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    handleRouteError(res, 'DELETE /api/budgets/:id', err);
  }
});

// Savings Goals CRUD
app.get('/api/savings', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const rows = await listSavingsGoals(req.dbUser!.id);
    const goals = rows.map((g) => {
      const targetAmount = Number(g.targetAmount);
      const currentAmount = Number(g.currentAmount);
      return {
        ...g,
        targetAmount,
        currentAmount,
        progress:
          targetAmount > 0
            ? Math.round(Math.min(100, (currentAmount / targetAmount) * 100) * 100) / 100
            : 0,
        remaining: Math.max(0, Math.round((targetAmount - currentAmount) * 100) / 100),
      };
    });
    res.json({ goals });
  } catch (err) {
    handleRouteError(res, 'GET /api/savings', err);
  }
});

app.post('/api/savings', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = savingsCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid savings goal' });
      return;
    }
    const row = await createSavingsGoal(req.dbUser!.id, parsed.data);
    res.status(201).json({
      goal: {
        ...row,
        targetAmount: Number(row.targetAmount),
        currentAmount: Number(row.currentAmount),
      },
    });
  } catch (err) {
    handleRouteError(res, 'POST /api/savings', err);
  }
});

app.put('/api/savings/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseId(req.params['id'] ?? '');
    if (!id) {
      res.status(400).json({ error: 'Invalid savings goal ID' });
      return;
    }
    const parsed = savingsUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid savings goal' });
      return;
    }
    const row = await updateSavingsGoal(req.dbUser!.id, id, parsed.data);
    if (!row) {
      res.status(404).json({ error: 'Savings goal not found' });
      return;
    }
    res.json({
      goal: {
        ...row,
        targetAmount: Number(row.targetAmount),
        currentAmount: Number(row.currentAmount),
      },
    });
  } catch (err) {
    handleRouteError(res, 'PUT /api/savings/:id', err);
  }
});

app.delete('/api/savings/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseId(req.params['id'] ?? '');
    if (!id) {
      res.status(400).json({ error: 'Invalid savings goal ID' });
      return;
    }
    const deleted = await deleteSavingsGoal(req.dbUser!.id, id);
    if (!deleted) {
      res.status(404).json({ error: 'Savings goal not found' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    handleRouteError(res, 'DELETE /api/savings/:id', err);
  }
});

// AI Financial Assistant Chat
app.get('/api/ai/chat', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const history = await listChatHistory(req.dbUser!.id);
    res.json({ messages: history });
  } catch (err) {
    handleRouteError(res, 'GET /api/ai/chat', err);
  }
});

app.post('/api/ai/chat', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid chat prompt' });
      return;
    }
    const userId = req.dbUser!.id;
    const month = parsed.data.month ?? getCurrentMonth();

    const [allTx, budgetRows, goals, history] = await Promise.all([
      listTransactions(userId),
      listBudgets(userId, month),
      listSavingsGoals(userId),
      listChatHistory(userId, 16),
    ]);

    const summary = computeDashboardSummary(month, allTx, budgetRows, goals);
    const predictions = computeExpensePredictions(month, allTx);
    const financialContext = buildFinancialContextForAi(
      month,
      req.dbUser!.currency,
      summary,
      predictions,
      allTx,
    );

    const reply = await generateFinancialChatReply({
      question: parsed.data.message,
      financialContext,
      recentHistory: history.map((h) => ({
        role: h.role === 'assistant' ? 'assistant' : 'user',
        content: h.content,
      })),
    });

    const userMsg = await appendChatMessage(userId, 'user', parsed.data.message);
    const assistantMsg = await appendChatMessage(userId, 'assistant', reply);

    res.json({ userMessage: userMsg, assistantMessage: assistantMsg, reply });
  } catch (err) {
    handleRouteError(res, 'POST /api/ai/chat', err);
  }
});

app.delete('/api/ai/chat', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await clearChatHistory(req.dbUser!.id);
    res.json({ cleared: true });
  } catch (err) {
    handleRouteError(res, 'DELETE /api/ai/chat', err);
  }
});

// AI Spending Insights
app.get('/api/ai/insights', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const rawMonth = req.query['month'];
    const month =
      typeof rawMonth === 'string' && monthRegex.test(rawMonth)
        ? rawMonth
        : getCurrentMonth();
    const userId = req.dbUser!.id;
    const [allTx, budgetRows, goals, stored] = await Promise.all([
      listTransactions(userId),
      listBudgets(userId, month),
      listSavingsGoals(userId),
      listAiInsights(userId, month),
    ]);
    const summary = computeDashboardSummary(month, allTx, budgetRows, goals);
    const fallback = buildDeterministicInsights(month, req.dbUser!.currency, summary);

    res.json({
      month,
      source: stored.length > 0 ? 'gemini' : 'statistical',
      insights: stored.length > 0 ? stored : fallback,
      summary: {
        monthlyIncome: summary.monthlyIncome,
        monthlyExpenses: summary.monthlyExpenses,
        netMonthlySavings: summary.netMonthlySavings,
        savingsRate: summary.savingsRate,
        categoryBreakdown: summary.categoryBreakdown,
        budgets: summary.budgets,
        transactionCount: summary.transactionCount,
      },
    });
  } catch (err) {
    handleRouteError(res, 'GET /api/ai/insights', err);
  }
});

app.post('/api/ai/insights/generate', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const rawMonth = req.body?.month;
    const month =
      typeof rawMonth === 'string' && monthRegex.test(rawMonth)
        ? rawMonth
        : getCurrentMonth();
    const userId = req.dbUser!.id;

    const [allTx, budgetRows, goals] = await Promise.all([
      listTransactions(userId),
      listBudgets(userId, month),
      listSavingsGoals(userId),
    ]);
    if (allTx.length === 0) {
      res.status(400).json({
        error: 'Add at least one transaction before generating AI financial insights.',
      });
      return;
    }

    const summary = computeDashboardSummary(month, allTx, budgetRows, goals);
    const predictions = computeExpensePredictions(month, allTx);
    const context = buildFinancialContextForAi(
      month,
      req.dbUser!.currency,
      summary,
      predictions,
      allTx,
    );

    const generated = await generateAiSpendingInsights(context);
    const saved = await replaceAiInsightsForMonth(userId, month, generated);
    res.json({ month, source: 'gemini', insights: saved });
  } catch (err) {
    handleRouteError(res, 'POST /api/ai/insights/generate', err);
  }
});

// Expense Predictions
app.get('/api/ai/predictions', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const rawMonth = req.query['month'];
    const month =
      typeof rawMonth === 'string' && monthRegex.test(rawMonth)
        ? rawMonth
        : getCurrentMonth();
    const allTx = await listTransactions(req.dbUser!.id);
    const predictions = computeExpensePredictions(month, allTx);
    res.json(predictions);
  } catch (err) {
    handleRouteError(res, 'GET /api/ai/predictions', err);
  }
});

// Reports & CSV Export
app.get('/api/reports/monthly', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const rawMonth = req.query['month'];
    const month =
      typeof rawMonth === 'string' && monthRegex.test(rawMonth)
        ? rawMonth
        : getCurrentMonth();
    const userId = req.dbUser!.id;
    const [allTx, budgetRows, goals] = await Promise.all([
      listTransactions(userId),
      listBudgets(userId, month),
      listSavingsGoals(userId),
    ]);
    const summary = computeDashboardSummary(month, allTx, budgetRows, goals);
    const monthTransactions = allTx
      .filter((t) => t.transactionDate.startsWith(month))
      .map((t) => ({ ...t, amount: Number(t.amount) }));
    res.json({ ...summary, monthTransactions });
  } catch (err) {
    handleRouteError(res, 'GET /api/reports/monthly', err);
  }
});

app.get('/api/reports/track', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const startDate =
      typeof req.query['startDate'] === 'string' && dateRegex.test(req.query['startDate'])
        ? req.query['startDate']
        : undefined;
    const endDate =
      typeof req.query['endDate'] === 'string' && dateRegex.test(req.query['endDate'])
        ? req.query['endDate']
        : undefined;

    const allTx = await listTransactions(req.dbUser!.id);
    const report = computeFinanceTrackReport(allTx, startDate, endDate);
    res.json(report);
  } catch (err) {
    handleRouteError(res, 'GET /api/reports/track', err);
  }
});

app.post('/api/reports/track/analyze', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const startDate =
      typeof req.body?.startDate === 'string' && dateRegex.test(req.body.startDate)
        ? req.body.startDate
        : undefined;
    const endDate =
      typeof req.body?.endDate === 'string' && dateRegex.test(req.body.endDate)
        ? req.body.endDate
        : undefined;

    const allTx = await listTransactions(req.dbUser!.id);
    const report = computeFinanceTrackReport(allTx, startDate, endDate);
    if (report.totals.transactionCount === 0) {
      res.status(400).json({
        error: 'No transactions found in the selected calendar date range to analyze.',
      });
      return;
    }

    const context = buildTrackContextForAi(req.dbUser!.currency, report);
    const analysis = await generateFinanceTrackAnalysis(context);
    res.json({ analysis, startDate: report.startDate, endDate: report.endDate });
  } catch (err) {
    handleRouteError(res, 'POST /api/reports/track/analyze', err);
  }
});

app.get('/api/reports/export', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const startDate =
      typeof req.query['startDate'] === 'string' && dateRegex.test(req.query['startDate'])
        ? req.query['startDate']
        : undefined;
    const endDate =
      typeof req.query['endDate'] === 'string' && dateRegex.test(req.query['endDate'])
        ? req.query['endDate']
        : undefined;

    const rows = await listTransactions(req.dbUser!.id, { startDate, endDate });
    const header = [
      'ID',
      'Date',
      'Title',
      'Type',
      'Category',
      'Amount',
      'Description',
    ].join(',');
    const lines = rows.map((r) =>
      [
        escapeCsvCell(r.id),
        escapeCsvCell(r.transactionDate),
        escapeCsvCell(r.title),
        escapeCsvCell(r.type),
        escapeCsvCell(r.category),
        escapeCsvCell(Number(r.amount).toFixed(2)),
        escapeCsvCell(r.description),
      ].join(','),
    );
    const csv = [header, ...lines].join('\n');
    const filename = `finwise-report-${startDate ?? 'all'}-to-${endDate ?? 'latest'}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  } catch (err) {
    handleRouteError(res, 'GET /api/reports/export', err);
  }
});

// Optional explicit sample starter data & reset
app.post('/api/account/seed-sample', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const result = await seedSampleDataForUser(req.dbUser!.id);
    res.json(result);
  } catch (err) {
    handleRouteError(res, 'POST /api/account/seed-sample', err);
  }
});

app.delete('/api/account/data', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await deleteAllUserData(req.dbUser!.id);
    res.json({ cleared: true });
  } catch (err) {
    handleRouteError(res, 'DELETE /api/account/data', err);
  }
});

async function startServer() {
  const isProd = process.env['NODE_ENV'] === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env['PORT']) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`FinWise AI server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
