// api/sync-pluggy.js — função serverless para a Vercel
// Coloque este arquivo na pasta `api/` do repositório MEU-FINANCEIRO.
// Ele roda no SERVIDOR, nunca no navegador. Por isso o Client Secret
// fica seguro aqui, nas variáveis de ambiente da Vercel.
//
// Variáveis de ambiente na Vercel (Settings → Environment Variables):
//   PLUGGY_CLIENT_ID
//   PLUGGY_CLIENT_SECRET
//   PLUGGY_ITEM_ID

const API = "https://api.pluggy.ai";

async function getApiKey() {
  const res = await fetch(`${API}/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientId: process.env.PLUGGY_CLIENT_ID,
      clientSecret: process.env.PLUGGY_CLIENT_SECRET,
    }),
  });
  if (!res.ok) throw new Error(`Pluggy auth falhou: ${res.status}`);
  const data = await res.json();
  return data.apiKey;
}

async function pluggyGet(apiKey, path) {
  const res = await fetch(`${API}${path}`, {
    headers: { "X-API-KEY": apiKey },
  });
  if (!res.ok) throw new Error(`Pluggy ${path} falhou: ${res.status}`);
  return res.json();
}

// Converte uma transação da Pluggy para o formato do meu-financeiro:
// { id, type: 'income' | 'expense', amount, date: 'YYYY-MM-DD',
//   description, category, pluggyId }
function toAppTransaction(tx) {
  const amount = Math.abs(Number(tx.amount || 0));
  const type =
    tx.type === "CREDIT" || Number(tx.amount || 0) > 0
      ? "income"
      : "expense";
  return {
    id: `pluggy-${tx.id}`,
    pluggyId: tx.id,
    type,
    amount,
    date: String(tx.date || tx.createdAt || "").slice(0, 10),
    description: tx.description || "Movimentação Santander",
    category: tx.category || "Outros",
    source: "santander-pluggy",
  };
}

module.exports = async (req, res) => {
  try {
    if (!process.env.PLUGGY_CLIENT_ID || !process.env.PLUGGY_CLIENT_SECRET || !process.env.PLUGGY_ITEM_ID) {
      return res.status(500).json({ error: "Faltam variáveis de ambiente na Vercel: PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET e PLUGGY_ITEM_ID." });
    }

    const apiKey = await getApiKey();
    // Diagnóstico: verifica o item antes de listar contas.
    // Se o Item ID não apontar para um item MeuPluggy conectado,
    // ou a autorização tiver expirado, as contas voltam vazias.
    const item = await pluggyGet(apiKey, `/items/${process.env.PLUGGY_ITEM_ID}`);
    const accountsData = await pluggyGet(apiKey, `/accounts?itemId=${process.env.PLUGGY_ITEM_ID}`);
    const accounts = accountsData.results ?? accountsData;

    const transactions = [];
    for (const account of accounts) {
      // A Pluggy desligou o endpoint antigo /transactions em junho/2026;
      // o atual é /v2/transactions.
      const txData = await pluggyGet(apiKey, `/v2/transactions?accountId=${account.id}`);
      const list = txData.results ?? txData;
      for (const tx of list) transactions.push(toAppTransaction(tx));
    }

    // Ordena da mais recente para a mais antiga
    transactions.sort((a, b) => String(b.date).localeCompare(String(a.date)));

    return res.status(200).json({
      item: {
        status: item.status,
        executionStatus: item.executionStatus,
        connectorName: item.connector?.name,
        consentExpiresAt: item.consentExpiresAt,
        error: item.error || null,
      },
      accounts: accounts.map((a) => ({
        id: a.id,
        name: a.name,
        balance: a.balance,
        currencyCode: a.currencyCode,
      })),
      transactions,
      count: transactions.length,
    });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
};
