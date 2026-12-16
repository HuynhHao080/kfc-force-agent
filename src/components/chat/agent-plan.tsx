"use client";
import type { AgentPlanSummary } from "@/lib/agent/plan-summary";
import { MenuImage } from "@/components/storefront/menu-image";
import { money } from "@/lib/storefront-types";

export function AgentPlan({
  plan,
  onViewProduct,
  disabled,
}: {
  plan: AgentPlanSummary;
  onViewProduct?: (id: string) => void;
  disabled?: boolean;
}) {
  return (
    <section className="agent-plan" aria-label="Phương án agent đề xuất">
      <div className="agent-plan-heading">
        <span>Phương án đề xuất</span>
        <span aria-hidden="true">↗</span>
      </div>
      {plan.items.map((item, index) => (
        <button
          type="button"
          className="agent-plan-item"
          key={`${item.id}-${index}`}
          disabled={disabled || !onViewProduct}
          onClick={() => onViewProduct?.(item.id)}
          aria-label={`Xem phương án ${item.name}`}
        >
          <MenuImage
            imageUrl={item.imageUrl}
            alt={item.name}
            width={76}
            height={76}
          />
          <span>
            <strong>{item.name}</strong>
            <small>
              {item.quantity} phần × {money(item.price)}
            </small>
          </span>
          <b>{money(item.quantity * item.price)}</b>
        </button>
      ))}
      {plan.reason && <p className="agent-plan-reason">{plan.reason}</p>}
      <div className="agent-plan-total">
        <span>Tạm tính phương án</span>
        <strong>{money(plan.totalVnd)}</strong>
      </div>
      <small className="agent-plan-price-time">
        Giá ghi nhận khi lập phương án.
      </small>
      {plan.budgetVnd !== undefined && (
        <dl className="agent-plan-budget">
          <div>
            <dt>Ngân sách tổng giỏ</dt>
            <dd>{money(plan.budgetVnd)}</dd>
          </div>
          {plan.projectedCartTotalVnd !== undefined && (
            <div>
              <dt>Giỏ sau khi duyệt</dt>
              <dd>{money(plan.projectedCartTotalVnd)}</dd>
            </div>
          )}
        </dl>
      )}
    </section>
  );
}
