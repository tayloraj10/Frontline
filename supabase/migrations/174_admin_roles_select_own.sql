-- Let a user read their own admin_roles rows. The frontend needs this to show payment
-- features to payments admins in the same query batch as the profile lookup, instead of a
-- round trip through the API on every page. Read only: inserting and deleting roles stays
-- site-admin-only, and a user still cannot see anyone else's roles.

CREATE POLICY "admin_roles_select_own" ON admin_roles
  FOR SELECT USING (user_id = auth.uid());
