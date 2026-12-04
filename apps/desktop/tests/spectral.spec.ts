import { test, expect, _electron as electron } from "@playwright/test";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

test("Scene acoustic physics, multi-array rig presets, FR-102 Spectral PAM & responsive layouts", async ({}, info) => {
  test.setTimeout(150000);
  const folder = await mkdtemp(path.join(tmpdir(), "pam-spectral-"));
  const project = path.join(folder, "project");
  await mkdir(project);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: [`--user-data-dir=${path.join(folder, "profile")}`, "."],
    env,
    timeout: 60000,
  });
  let page = await app.firstWindow();
  const errors: string[] = [];

  try {
    await expect
      .poll(
        () => {
          const p = app
            .windows()
            .find((w) => w.url() === "app://studio/index.html");
          if (p) page = p;
          return !!p;
        },
        { timeout: 60000 },
      )
      .toBe(true);
    page.on("pageerror", (e) => errors.push(e.message));
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL() === "app://studio/index.html")
        ?.setPosition(-3000, 0);
    });

    await expect(
      page.getByRole("button", { name: "New", exact: true }),
    ).toBeEnabled();
    await app.evaluate(({ dialog }, target) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [target],
      });
    }, project);

    await page.getByRole("button", { name: "New", exact: true }).click();
    await page
      .getByRole("dialog", { name: "New project", exact: true })
      .getByRole("button", { name: "Create", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Simulate", exact: true }),
    ).toBeEnabled();

    // 1. Verify Scene acoustic physics telemetry & one-click Rig Presets
    await page.getByRole("tab", { name: "Scene", exact: true }).click();
    await expect(page.getByText("Wavelength λ", { exact: true })).toBeVisible();
    await expect(page.getByText("Pitch / λ", { exact: true })).toBeVisible();
    await expect(page.getByText("Diffraction Δx × Δz", { exact: true })).toBeVisible();

    const rigSelect = page.getByLabel("Array rig preset", { exact: true });
    await rigSelect.selectOption("cage4");
    await expect(
      page.getByRole("button", { name: "Select receive array 4" }),
    ).toBeVisible();

    // Switch to dark appearance and capture Scene CAD with 4-array cage + physics telemetry
    await page
      .getByRole("button", { name: "Toggle dark appearance", exact: true })
      .click();
    await page.screenshot({
      path: info.outputPath("scene-rig-physics-dark.png"),
    });

    // Switch back to light appearance & single array before fast RF simulation
    await page
      .getByRole("button", { name: "Toggle dark appearance", exact: true })
      .click();
    await rigSelect.selectOption("single");

    // 2. Simulate RF & inspect Spectral PAM view
    await page.getByRole("tab", { name: "Analysis", exact: true }).click();
    await page
      .getByRole("spinbutton", { name: "Grid size per axis", exact: true })
      .fill("33");
    await page.getByRole("button", { name: "Simulate", exact: true }).click();
    await expect(page.getByRole("img", { name: /RF overview;/ })).toBeVisible({
      timeout: 30000,
    });

    await page.getByRole("tab", { name: "Spectral", exact: true }).click();
    await expect(
      page.getByRole("img", {
        name: "Multi-channel RF power spectral density",
        exact: true,
      }),
    ).toBeVisible({ timeout: 20000 });
    await expect(
      page.getByRole("img", { name: /Fund f₀ · TEA/ }),
    ).toBeVisible({ timeout: 20000 });
    await expect(page.getByText("Peak frequency", { exact: true })).toBeVisible();

    await page.screenshot({ path: info.outputPath("spectral-light.png") });

    // Switch to Broadband band & Dark theme
    await page
      .getByRole("group", { name: "Cavitation spectral bands", exact: true })
      .getByRole("button", { name: "Broadband", exact: true })
      .click();
    await expect(
      page.getByRole("img", { name: /Broadband · TEA/ }),
    ).toBeVisible({ timeout: 20000 });
    await page
      .getByRole("button", { name: "Toggle dark appearance", exact: true })
      .click();
    await page.screenshot({ path: info.outputPath("spectral-dark.png") });

    // Switch to Custom band & update custom bounds
    await page
      .getByRole("group", { name: "Cavitation spectral bands", exact: true })
      .getByRole("button", { name: "Custom", exact: true })
      .click();
    await page
      .getByLabel("Custom band low (MHz)", { exact: true })
      .fill("0.7");
    await page
      .getByLabel("Custom band high (MHz)", { exact: true })
      .fill("1.3");
    await expect(
      page.getByRole("img", { name: /Custom · TEA/ }),
    ).toBeVisible({ timeout: 20000 });

    // Export spectral breakdown to CSV via native dialog mock
    const csvOut = path.join(folder, "spectral-bands.csv");
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: target,
      });
    }, csvOut);
    await page.getByRole("button", { name: "Export CSV", exact: true }).click();
    await expect
      .poll(async () => {
        try {
          return (await readFile(csvOut, "utf-8")).length;
        } catch {
          return 0;
        }
      })
      .toBeGreaterThan(100);

    // 3. Compact 1024x720 responsiveness check — verify 0 window overflow
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL() === "app://studio/index.html")
        ?.setSize(1024, 720);
    });
    await expect
      .poll(() => page.evaluate(() => window.innerWidth))
      .toBeLessThanOrEqual(1030);
    await page.screenshot({
      path: info.outputPath("spectral-compact-1024.png"),
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1,
      ),
    ).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollHeight <= window.innerHeight + 1,
      ),
    ).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
});
