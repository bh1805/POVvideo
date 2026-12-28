-- Seed initial active protocol for Phase 1
insert into public.protocols (
    id,
    title,
    vertical,
    instructions_md,
    min_fps,
    min_height,
    min_hand_visibility_pct,
    max_blur_fail_pct,
    allowed_verbs,
    active
)
values (
    '11111111-1111-4111-8111-111111111111',
    'T-Shirt Folding POV',
    'laundry',
    $md$
# T-Shirt Folding POV Protocol

## Camera & Environment
- Mount camera at forehead or chest level tilted down toward the folding surface.
- Record at minimum 1080p resolution and 30 FPS in steady, diffuse lighting.
- Keep the flat workspace clear of distracting objects; avoid direct reflections or backlighting.

## Hand Visibility & Framing
- Keep both hands and the full t-shirt silhouette inside the frame throughout the episode (>= 85% hand visibility).
- Pause briefly if a garment slips and record recovery actions explicitly (`re-grasp`).

## Episode Flow
1. Start with a single t-shirt placed flat or lightly crumpled on the table.
2. Smooth the fabric, fold each sleeve inward, fold the torso into a neat rectangle, and place the finished shirt flat.
3. End once both hands release the folded shirt and rest cleanly inside the frame.

## Annotation Guidelines
- Label contiguous temporal subtasks (`start_sec`, `end_sec`) with exact action verbs from the allowed list: `reach`, `grasp`, `lift`, `fold`, `smooth`, `place`, `re-grasp`.
- Specify `hand_used` (`left`, `right`, or `both`) and `outcome` (`success`, `failure`, or `recovery`).
$md$,
    30,
    1080,
    85.0,
    15.0,
    ARRAY['reach', 'grasp', 'lift', 'fold', 'smooth', 'place', 're-grasp'],
    true
)
on conflict (id) do update
set
    title = excluded.title,
    vertical = excluded.vertical,
    instructions_md = excluded.instructions_md,
    min_fps = excluded.min_fps,
    min_height = excluded.min_height,
    min_hand_visibility_pct = excluded.min_hand_visibility_pct,
    max_blur_fail_pct = excluded.max_blur_fail_pct,
    allowed_verbs = excluded.allowed_verbs,
    active = excluded.active;
