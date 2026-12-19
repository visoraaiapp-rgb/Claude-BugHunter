import { xprisma } from "@opentrader/db";
import { capitalcom, type CredentialsResolver } from "./capitalcom.js";

export { capitalcom };
export * from "./capitalcom.js";

/**
 * Les instances « publiques » (graphiques, prix, comptes simulés) n'ont pas
 * d'identifiants, mais l'API Capital.com exige une session même pour les prix.
 * On réutilise alors le premier compte Capital.com enregistré, de préférence
 * dans le même environnement (démo ou réel).
 */
export const capitalcomCredentialsFromDb: CredentialsResolver = async (demo) => {
  const accounts = await xprisma.exchangeAccount.findMany({
    where: { exchangeCode: "CAPITALCOM", isPaperAccount: false },
    orderBy: { id: "asc" },
  });
  const account = accounts.find((a: { isDemoAccount: boolean }) => a.isDemoAccount === demo) ?? accounts[0];
  if (!account) return null;

  return {
    apiKey: account.apiKey,
    identifier: account.secretKey,
    password: account.password ?? "",
    demo: account.isDemoAccount,
  };
};

export function createCapitalcom(credentials?: { apiKey?: string; secret?: string; password?: string }) {
  return new capitalcom({ ...credentials, credentialsResolver: capitalcomCredentialsFromDb });
}
