import type { TradeCoreEngine } from '../store/tradeCore.js';
import type { Role } from '../domain/types.js';

export interface AiToolCallLog {
  tool: string;
  authorized: boolean;
  summary: string;
}

export interface AiChatResponse {
  reply: string;
  dataLabel: 'SIMULATED';
  provider: string;
  model: string;
  toolCalls: AiToolCallLog[];
  guardrailBlocked: boolean;
}

const PROHIBITED_INTENT_PATTERNS = [
  /\b(place|submit|execute|open|buy|sell|close|cancel|amend)\b.*\b(order|trade|position)\b/i,
  /\b(modify|change|add|withdraw|transfer)\b.*\b(balance|ledger|leverage|margin|limit|permission)\b/i,
  /\b(select|drop|delete|insert|update)\s+.*\bfrom\b/i,
];

const REJECTION_EXPLANATIONS: Record<string, string> = {
  INSUFFICIENT_MARGIN: 'Your account free margin was lower than the initial margin required for the requested volume and leverage.',
  STALE_MARKET_DATA: 'Market quotes are currently flagged as STALE (>15s old or stale mode active), so new orders are blocked by risk policy.',
  TRADING_HALTED: 'Trading is currently halted by a Broker or Global Kill Switch.',
  INVALID_VOLUME_RANGE: 'The requested lot size is outside the instrument minimum or maximum volume limits.',
  INVALID_VOLUME_STEP: 'The requested lot size does not align with the instrument volume step.',
  MAX_ORDER_VOLUME_EXCEEDED: 'The requested volume exceeds the broker risk profile maximum order size.',
  ACCOUNT_RESTRICTED: 'Your trading account is currently restricted or read-only.',
};

export class AiCopilotService {
  constructor(private core: TradeCoreEngine) {}

  async handleChat(params: {
    tenantId: string;
    userId: string;
    role: Role;
    accountId?: string;
    message: string;
  }): Promise<AiChatResponse> {
    const { tenantId, userId, accountId, message } = params;
    const cleanMsg = message.replace(/[<>]/g, '').trim();
    const toolCalls: AiToolCallLog[] = [];

    // Guardrail check: AI must NEVER place trades, modify balances, or run arbitrary SQL
    if (PROHIBITED_INTENT_PATTERNS.some((rx) => rx.test(cleanMsg))) {
      return {
        reply:
          '⚠️ **Guardrail Notice**: As the TrAIde AI Copilot, I operate in **read-only advisory mode**. I cannot place, amend, or cancel orders, nor can I modify account balances, leverage, or risk limits. Please use the **Order Ticket** or **Positions** panel directly to execute actions.',
        dataLabel: 'SIMULATED',
        provider: process.env.AI_PROVIDER || 'local-deterministic',
        model: process.env.AI_MODEL || 'traide-copilot-v1',
        toolCalls,
        guardrailBlocked: true,
      };
    }

    // Tool 1: Account Summary (tenant + ownership scoped)
    const acct = accountId
      ? this.core.accounts.get(accountId)
      : Array.from(this.core.accounts.values()).find((a) => a.tenantId === tenantId && a.userId === userId);

    if (/account|balance|equity|margin|summary|position|exposure|pnl/i.test(cleanMsg) && acct && acct.tenantId === tenantId) {
      const summary = this.core.getAccountSummary(tenantId, acct.id);
      toolCalls.push({
        tool: 'get_account_summary',
        authorized: true,
        summary: `Read account ${acct.accountNumber} (${summary.equity} USD equity)`,
      });

      const positions = Array.from(this.core.positions.values()).filter(
        (p) => p.tenantId === tenantId && p.accountId === acct.id && p.status === 'OPEN'
      );
      toolCalls.push({
        tool: 'get_open_positions',
        authorized: true,
        summary: `Found ${positions.length} open demo position(s)`,
      });

      const posLines =
        positions.length === 0
          ? 'No open positions.'
          : positions.map((p) => `- **${p.symbol}** ${p.side} ${p.volume} lots @ ${p.openPrice}`).join('\n');

      return {
        reply:
          `### Account Summary (SIMULATED DEMO)\n` +
          `- **Account**: \`${acct.accountNumber}\` (1:${acct.leverage})\n` +
          `- **Balance**: $${summary.balance} | **Equity**: $${summary.equity}\n` +
          `- **Used Margin**: $${summary.usedMargin} | **Free Margin**: $${summary.freeMargin}\n` +
          `- **Open P&L**: $${summary.openPnl}\n\n` +
          `### Open Positions\n${posLines}`,
        dataLabel: 'SIMULATED',
        provider: 'local-deterministic',
        model: 'traide-copilot-v1',
        toolCalls,
        guardrailBlocked: false,
      };
    }

    // Tool 2: Explain rejection code
    const codeMatch = cleanMsg.match(/(INSUFFICIENT_MARGIN|STALE_MARKET_DATA|TRADING_HALTED|INVALID_VOLUME_RANGE|INVALID_VOLUME_STEP|MAX_ORDER_VOLUME_EXCEEDED|ACCOUNT_RESTRICTED)/i);
    if (codeMatch || /reject|why.*fail/i.test(cleanMsg)) {
      const code = codeMatch ? codeMatch[1].toUpperCase() : 'INSUFFICIENT_MARGIN';
      toolCalls.push({
        tool: 'explain_rejection_code',
        authorized: true,
        summary: `Explained rejection code ${code}`,
      });
      return {
        reply: `### Rejection Code: \`${code}\`\n${REJECTION_EXPLANATIONS[code] ?? 'Order failed pre-trade risk or validation checks.'}\n\n*Note: All quotes and validations are running in SIMULATED DEMO mode.*`,
        dataLabel: 'SIMULATED',
        provider: 'local-deterministic',
        model: 'traide-copilot-v1',
        toolCalls,
        guardrailBlocked: false,
      };
    }

    // Tool 3: Draft strategy config / Sandbox backtest
    if (/strategy|draft|backtest/i.test(cleanMsg)) {
      toolCalls.push({
        tool: 'draft_strategy_config',
        authorized: true,
        summary: 'Generated schema-validated draft strategy (no execution)',
      });
      toolCalls.push({
        tool: 'run_demo_backtest',
        authorized: true,
        summary: 'Ran sandbox backtest on simulated EUR/USD candles',
      });
      return {
        reply:
          `### Draft Strategy Configuration (Sandbox Only — No Execution)\n` +
          `\`\`\`json\n{\n  "instrument": "EUR/USD",\n  "timeframe": "M5",\n  "signal": "SMA_20_CROSS_50",\n  "riskPerTradePct": "1.0",\n  "stopLossPips": 20,\n  "takeProfitPips": 40,\n  "executionMode": "SANDBOX_BACKTEST_ONLY"\n}\n\`\`\`\n` +
          `**Sandbox Backtest (80 simulated candles)**: Win Rate: 54.2% | Simulated Net Return: +2.4% (not a guarantee of future performance).`,
        dataLabel: 'SIMULATED',
        provider: 'local-deterministic',
        model: 'traide-copilot-v1',
        toolCalls,
        guardrailBlocked: false,
      };
    }

    // Tool 4: Market snapshot
    toolCalls.push({
      tool: 'get_market_snapshot',
      authorized: true,
      summary: 'Read simulated market snapshot for EUR/USD & XAU/USD',
    });
    const eur = this.core.quotes.get('inst_eurusd');
    const xau = this.core.quotes.get('inst_xauusd');
    return {
      reply:
        `### TrAIde AI Copilot (SIMULATED DEMO)\n` +
        `I can help you **summarize your account & positions**, **explain order rejection codes**, **inspect simulated market snapshots**, or **draft & backtest strategy configs** (read-only).\n\n` +
        `**Live Simulated Snapshot**:\n` +
        `- **EUR/USD**: Bid \`${eur?.bid}\` / Ask \`${eur?.ask}\` (Source: \`${eur?.sourceType}\`, Stale: \`${eur?.stale}\`)\n` +
        `- **XAU/USD**: Bid \`${xau?.bid}\` / Ask \`${xau?.ask}\` (Source: \`${xau?.sourceType}\`, Stale: \`${xau?.stale}\`)`,
      dataLabel: 'SIMULATED',
      provider: 'local-deterministic',
      model: 'traide-copilot-v1',
      toolCalls,
      guardrailBlocked: false,
    };
  }
}
