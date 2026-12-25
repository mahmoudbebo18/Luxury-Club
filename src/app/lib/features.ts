// Member features that are switched off for now (client request, 21 Dec 2026: MyFatoorah approves the
// membership only as a discount membership, so everything but offers and coupons is hidden).
// To bring one back: set it to true, publish the matching service from Admin → Services, and restore
// the public pages from the git tag with-member-services (see dasman-plan.md).
export const FEATURES: { services: boolean; activities: boolean; ambassador: boolean } = {
  /** "My services" page (/account/services) and its links. */
  services: false,
  /** Activities, workshops, sign-up and check-in (/account/activities, /account/checkin). */
  activities: true, // back on 25 Dec 2026, client request
  /** Ambassador programme: applying, invite code on sign-up, check-in by scan. */
  ambassador: false,
};
