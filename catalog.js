// Editable starting estimates for common Matrix stacks; check the machine label.
const groups = [
  ["Chest & Shoulders", [
    ["Chest Press", 20.40, 6.80, 10],
    ["Converging Chest Press", 20.40, 6.80, 10],
    ["Pectoral Fly", 13.62, 4.54, 12],
    ["Rear Delt", 9.08, 4.54, 12],
    ["Shoulder Press", 13.62, 4.54, 10],
    ["Converging Shoulder Press", 20.40, 6.80, 10],
    ["Lateral Raise", 9.08, 4.54, 12]
  ]],
  ["Back", [
    ["Lat Pulldown", 27.20, 6.80, 10],
    ["Diverging Lat Pulldown", 27.20, 6.80, 10],
    ["Seated Row", 27.20, 6.80, 10],
    ["Diverging Seated Row", 27.20, 6.80, 10]
  ]],
  ["Arms & Bodyweight Assist", [
    ["Biceps Curl", 13.62, 4.54, 12],
    ["Triceps Press", 13.62, 4.54, 12],
    ["Triceps Extension", 13.62, 4.54, 12],
    ["Assisted Dip", 34.00, 6.80, 8, true],
    ["Assisted Pull-Up (Traction)", 40.80, 6.80, 8, true]
  ]],
  ["Core", [
    ["Abdominal Crunch", 13.62, 4.54, 12],
    ["Back Extension", 20.40, 6.80, 12],
    ["Rotary Torso", 13.62, 4.54, 12]
  ]],
  ["Legs & Glutes", [
    ["Leg Press", 54.42, 9.07, 12],
    ["Leg Extension", 20.40, 6.80, 12],
    ["Seated Leg Curl", 13.62, 4.54, 12],
    ["Prone (Lying) Leg Curl", 13.62, 4.54, 12],
    ["Hip Adductor", 20.40, 6.80, 12],
    ["Hip Abductor", 20.40, 6.80, 12],
    ["Rotary Hip", 13.62, 4.54, 12],
    ["Calf Press / Calf Extension", 36.28, 9.07, 15],
    ["Glute", 20.40, 6.80, 12],
    ["Hip Thrust", 36.28, 9.07, 10]
  ]]
];
export const GROUPS = groups.map(([name]) => name);
export const BASE_EXERCISES = groups.flatMap(([group, rows]) => rows.map(([name, load, increment, target, assisted = false]) => ({
  id: `matrix-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-$/, "")}`,
  name, group, load, increment, target, sets: 5, rest: 60, assisted, instructions: ""
})));
export const canonicalName = name => name.trim().toLowerCase().replace("seated cable row", "seated row");
