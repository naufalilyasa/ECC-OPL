---
name: notification-system
description: "Notification surface system — notifications are a system of four surfaces at four volumes (toast slides in the corner, banner takes the full top, modal blocks everything, badge just sits there); severity/trigger picks the surface, never habit (new message = toast, server degraded = banner, card declined = modal, 3 unread comments = badge), persistence is part of the contract (toast auto-dismiss 4s + undo for destructive, banner stays until X, modal demands a choice, badge waits quietly until cleared), three toasts breathe in a stack but three modals are a trainwreck, wrong surface / over-escalation = zero attention. Make sure to use this skill whenever building or reviewing notifications, alerts, banners, modals for messages, badges, or deciding toast vs banner vs modal — even if the user only says \"notifikasinya gimana\" or \"alert ini taruh mana\"."
---

# Notification System

Distilled 2026-12-25 from `~/Downloads/Video/design-ui-ux/Facebook (20).mp4`
(50.1s, designmotionhq) via faster-whisper transcript + 8-frame contact
sheet. Cross-verified same day against
designmotionhq.com/patterns/notification-system — all rules match the web
page (four surfaces, trigger picks volume with the same four examples,
persistence contract, stack behavior, over-escalation = zero attention).
The official Instagram/Facebook posts of this version were not found
indexed via browser search on 2026-12-25; the owner's Facebook download
is the primary source.

Frame-only details: lifecycle labels AUTO-DISMISS 4s + UNDO / MANUAL
CLICK X / BLOCKING REQUIRES ACTION / QUIET UNTIL CLEARED, "Persistence
is part of the contract", stack examples (Saved to drafts / Comment
added / Item archived toasts vs stacked Update available modals).
Differences vs web: video fixes toast at 4 seconds, web says "a few
seconds"; video scopes undo to destructive actions, web says toasts
"should offer undo" generally. Notes for owner curation: overlaps
toast-notifications (toast timing/undo detail), error-states (severity
drives surface), and a future Modal Hierarchy pattern; precedence is an
owner curation decision.

## Rules

1. **Four surfaces, four volumes.** Toast slides in the corner, banner
   takes the full top, modal blocks everything, badge just sits there.
   Same content, four different volumes — pick deliberately.
2. **Severity picks the surface, never habit.** New message = toast,
   server degraded = banner, card declined = modal, 3 unread comments
   = badge. The trigger picks the volume.
3. **Persistence is part of the contract.** Toast auto-dismisses in
   4 seconds (add undo for destructive actions); banner stays until
   the user clicks X; modal demands a choice before anything else
   moves; badge waits quietly until cleared.
4. **Stack behavior.** Three toasts breathe in a stack; three modals
   are a trainwreck. Never queue blocking dialogs on top of each other.
5. **Wrong surface = zero attention.** Mixed surfaces by severity,
   never by habit. Over-escalating everything to the loudest surface
   trains users to tune out.
