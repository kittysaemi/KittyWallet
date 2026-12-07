import React from "react";
import { useSearchParams } from "react-router-dom";
import { AutoItemsManageTab } from "../fixed-expense/AutoItemsManageTab";
import { FavoriteTransactionsManageTab } from "../favorite-transactions/FavoriteTransactionsManageTab";

export type TransactionManageSubTab = "favorites" | "auto-items";

const SUB_TABS: { key: TransactionManageSubTab; label: string }[] = [
  { key: "favorites", label: "자주 쓰는 거래" },
  { key: "auto-items", label: "자동등록 거래" }
];

/** 관리 화면 "거래관리" 탭(화면정의 §22·§24): 서브탭 "자주 쓰는 거래" / "자동등록 거래". 라우트 `/manage?tab=transactions&sub=`. */
export const TransactionManageTab: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawSub = searchParams.get("sub");
  const sub: TransactionManageSubTab = rawSub === "auto-items" ? "auto-items" : "favorites";

  const setSub = (next: TransactionManageSubTab) =>
    setSearchParams({ tab: "transactions", sub: next }, { replace: true });

  return (
    <div className="flex flex-col gap-4">
      <div
        role="tablist"
        aria-label="거래관리 서브탭"
        className="flex gap-1 rounded-xl bg-[var(--color-bg-secondary)] p-1"
      >
        {SUB_TABS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={sub === key}
            onClick={() => setSub(key)}
            className={`min-h-10 flex-1 whitespace-nowrap rounded-lg px-2 text-sm font-semibold transition ${
              sub === key
                ? "bg-[var(--color-bg-card)] text-[var(--color-text-primary)] shadow-sm"
                : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {sub === "favorites" ? <FavoriteTransactionsManageTab /> : <AutoItemsManageTab />}
    </div>
  );
};
