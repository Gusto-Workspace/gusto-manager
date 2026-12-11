import assert from "node:assert/strict";
import { test } from "node:test";
import { accountProfileKey, accountProfileReducer, profileFromToken, selectAccountProfile } from "../src/contexts/account-profile-cache.mjs";

test("account profiles are scoped to identity and reject stale responses", () => {
  const first = accountProfileKey({ id: "one", role: "employee" });
  const second = accountProfileKey({ id: "two", role: "owner" });
  let state = accountProfileReducer(null, { type: "loading", key: first, request: 1 });
  state = accountProfileReducer(state, { type: "loading", key: second, request: 2 });
  state = accountProfileReducer(state, { type: "loaded", key: first, request: 1, data: { firstname: "old" } });
  assert.equal(state.key, second);
  assert.equal(state.data, null);
  state = accountProfileReducer(state, { type: "loaded", key: second, request: 2, data: { firstname: "new" } });
  assert.equal(state.data.firstname, "new");
  state = accountProfileReducer(state, { type: "saved", key: second, data: { firstname: "saved" } });
  state = accountProfileReducer(state, { type: "loaded", key: second, request: 2, data: { firstname: "stale" } });
  assert.equal(state.data.firstname, "saved");
  assert.equal(accountProfileReducer(state, { type: "clear" }), null);
});

test("saved account claims update only the current profile with canonical photo and phone", () => {
  const current = { firstname: "Before", phone: "old", profilePicture: { url: "old" } };
  assert.deepEqual(profileFromToken(current, { role: "employee", firstname: "After", phone: "new", profilePictureUrl: null }),
    { firstname: "After", phone: "new", profilePicture: null });
  assert.deepEqual(profileFromToken({ phoneNumber: "old" }, { role: "owner", phoneNumber: "new" }), { phoneNumber: "new" });
  const state = { key: "employee:one", data: current, request: 1 };
  assert.equal(accountProfileReducer(state, { type: "saved", key: "employee:two", data: {} }), state);
});

test("the cached profile contains only fields needed by settings", () => {
  assert.deepEqual(selectAccountProfile({ firstname: "Alex", phone: "123", profilePicture: { url: "photo", public_id: "private" }, shifts: [{ id: 1 }] }, "employee"),
    { firstname: "Alex", phone: "123", profilePicture: { url: "photo" } });
});
