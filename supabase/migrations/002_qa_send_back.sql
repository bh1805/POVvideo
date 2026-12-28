-- Allow QA reviewers to send clips back to 'in_annotation' with a rejection_reason.
drop policy if exists clips_qa_review on public.clips;

create policy clips_qa_review
    on public.clips
    for update
    to authenticated
    using (
        public.current_user_role() = 'qa'
        and status in ('in_qa', 'pre_qa_failed')
    )
    with check (
        public.current_user_role() = 'qa'
        and reviewed_by_id = auth.uid()
        and status in ('approved', 'rejected', 'ready_for_annotation', 'in_annotation')
    );
