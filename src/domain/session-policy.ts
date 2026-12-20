import type { AppData } from "./model";
import type { SessionRequest } from "./coach-request";

export function planExerciseIndices(
  data: AppData,
  request: SessionRequest,
  selected: number[],
): number[] {
  const preferred = (names: string[]) => {
    const matching = names.flatMap((name) =>
      request.indices.filter((index) => data.exercises[index]!.name === name),
    );
    return (
      request.requested.find((index) => matching.includes(index)) ??
      selected.find((index) => matching.includes(index)) ??
      matching[0]
    );
  };
  const priorities: string[][] = [];
  const focus = request.name.toLowerCase();
  if (request.fullBody || /\b(chest|push|upper)\b/.test(focus))
    priorities.push(["Chest Press", "Converging Chest Press"]);
  if (request.fullBody || /\b(back|pull|upper)\b/.test(focus))
    priorities.push(["Lat Pulldown", "Diverging Lat Pulldown", "Assisted Pull-Up (Traction)"]);
  if (!request.fullBody && /\b(back|pull)\b/.test(focus))
    priorities.push(["Seated Row", "Diverging Seated Row"]);
  if (request.fullBody || /\blegs\b/.test(focus)) {
    priorities.push(["Leg Press"], ["Seated Leg Curl", "Prone (Lying) Leg Curl"]);
    if (!request.fullBody)
      priorities.push(["Hip Thrust", "Glute"], ["Calf Press / Calf Extension"]);
  }
  if (/\b(arms|pull)\b/.test(focus)) priorities.push(["Biceps Curl"]);
  if (/\b(arms|push)\b/.test(focus))
    priorities.push(["Triceps Press", "Triceps Extension", "Assisted Dip"]);
  if (/\bshoulders\b/.test(focus))
    priorities.push(
      ["Shoulder Press", "Converging Shoulder Press"],
      ["Lateral Raise"],
      ["Rear Delt"],
    );
  if (request.fullBody || /\bcore\b/.test(focus))
    priorities.push(["Abdominal Crunch", "Rotary Torso"]);
  const primary = priorities.map(preferred).filter((index): index is number => index !== undefined);
  const movements = new Set<string>();
  return [...new Set([...request.requested, ...primary, ...selected, ...request.indices])]
    .filter((index) => {
      if (!request.indices.includes(index)) return false;
      const name = data.exercises[index]!.name.toLowerCase();
      const movement = /chest press/.test(name)
        ? "chest press"
        : /shoulder press/.test(name)
          ? "shoulder press"
          : /pulldown|pull-up/.test(name)
            ? "vertical pull"
            : /seated row/.test(name)
              ? "row"
              : /leg curl/.test(name)
                ? "leg curl"
                : /triceps|assisted dip/.test(name)
                  ? "triceps"
                  : name;
      if (movements.has(movement) && !request.requested.includes(index)) return false;
      movements.add(movement);
      return true;
    })
    .slice(0, Math.max(5, request.requested.length));
}
