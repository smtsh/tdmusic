import { test, expect } from "./fixtures";

test("stats ranges and clear-all-cache clears listen history", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.goto("/");
  await page.getByTestId("nav-more-toggle").click();
  await expect(
    page.getByTestId("nav-more-menu").getByRole("menuitem", { name: "Stats" }),
  ).toBeVisible();

  await page.goto("/stats");
  await expect(page.getByTestId("nav-breadcrumbs")).toHaveText("Stats");

  // The app's Dexie schema owns the DB version; seed only after it has created the store.
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await indexedDB.databases()).some((info) => info.name === "play-history"),
      ),
    )
    .toBe(true);

  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("play-history");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("open failed"));
    });
    const now = Date.now();
    const min = 60_001;
    const day = 86_400_000;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("plays", "readwrite");
      const store = tx.objectStore("plays");
      store.clear();
      store.add({ trackId: "track-smile", startedAt: now - day, endedAt: now - day + min });
      store.add({
        trackId: "track-smile",
        startedAt: now - day + 10_000,
        endedAt: now - day + 10_000 + min,
      });
      store.add({ trackId: "track-drink", startedAt: now - day, endedAt: now - day + min });
      store.add({
        trackId: "track-OLD",
        startedAt: now - 10 * day,
        endedAt: now - 10 * day + min,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("tx failed"));
    });
  });

  await page.reload();
  await expect(page.getByTestId("stats-row-track-smile")).toBeVisible();
  await expect(page.getByTestId("stats-count-track-smile")).toHaveText("2");
  await expect(page.getByTestId("stats-row-track-drink")).toBeVisible();
  await expect(page.getByTestId("stats-row-track-OLD")).toHaveCount(0);

  await page.getByRole("button", { name: "Last 30 days" }).click();
  await expect(page.getByTestId("stats-row-track-OLD")).toBeVisible();

  await page.goto("/settings");
  await page.getByRole("button", { name: "Clear all cache" }).click();
  await expect(page.getByRole("button", { name: "Confirm" })).toBeVisible();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("All music cache cleared.")).toBeVisible();
  await page.goto("/stats");
  await expect(page.getByText("No listening stats yet.")).toBeVisible();
});
