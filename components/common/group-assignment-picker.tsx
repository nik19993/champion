"use client";

import { groupCode } from "@/lib/domain/seasons";
import type { GroupSummary } from "@/lib/domain/types";

export function GroupAssignmentPicker({ groups, selected, coachCounts, disabled, canAdd = true, onToggle }: {
  groups: GroupSummary[];
  selected: string[];
  coachCounts?: ReadonlyMap<string, number>;
  disabled?: boolean;
  canAdd?: boolean;
  onToggle: (groupId: string, assigned: boolean) => void;
}) {
  const sections = [
    { title: "Вікові команди", items: groups.filter((group) => group.group_kind === "age") },
    { title: "Воротарські групи", items: groups.filter((group) => group.group_kind === "goalkeeper") },
    { title: "Групи локацій", items: groups.filter((group) => group.group_kind === "location") },
  ];
  return <div>{sections.map((section) => section.items.length > 0 && (
    <div key={section.title} className="assignment-section">
      <p className="field-caption">{section.title}</p>
      <div className="checkbox-grid">{section.items.map((group) => {
        const checked = selected.includes(group.id);
        const full = (coachCounts?.get(group.id) ?? 0) >= 2;
        return <label className="check-field" key={group.id}>
          <input type="checkbox" checked={checked} disabled={disabled || (!checked && (full || !canAdd))}
            onChange={(event) => onToggle(group.id, event.target.checked)} />
          <span>{groupCode(group)}{full && !checked ? " · Уже двоє тренерів" : ""}</span>
        </label>;
      })}</div>
    </div>
  ))}</div>;
}

