// Script & storyboard for the ContextBridge AI UI demo.
//
// Each step pairs one browser action with one short English narration line.
// Keep narration lines <= ~20 words so speech aligns cleanly with the action.
// Step order here drives narration generation, recording timing, and merge.

export const STEPS = [
  {
    id: "hero",
    narration:
      "Welcome to ContextBridge AI. Save your best prompts once, and use them in every AI chat.",
    async run({ page, helpers, urls }) {
      await helpers.moveTo(".hero-title");
      await helpers.pause(500);
      await helpers.moveTo(".hero-visual .mock-window");
      await helpers.pause(400);
    }
  },
  {
    id: "features",
    narration:
      "Create reusable context profiles for every role, tone, and client. Organize them into workspaces.",
    async run({ helpers }) {
      await helpers.clickSelector('a[href="#features"]');
      await helpers.pause(700);
      await helpers.scrollTo("#features .feature-card");
      await helpers.moveTo("#features .feature-card");
      await helpers.pause(400);
    }
  },
  {
    id: "create-profile",
    narration:
      "Open the extension popup, name a profile like Senior Python Dev, and describe the style you want.",
    async run({ page, helpers, urls }) {
      // Real popup.html / popup.js, with an in-memory chrome.* stub so it
      // runs outside the extension (see record.mjs installChromeStub).
      await helpers.installChromeStub();
      await page.goto(urls.popup, { waitUntil: "domcontentloaded" });
      await helpers.centerPopup();
      await helpers.clickSelector("#profile-title");
      await page.keyboard.type("Senior Python Dev", { delay: 40 });
      await helpers.clickSelector("#profile-context");
      await page.keyboard.type(
        "Write clean, typed, production-ready Python. Explain trade-offs briefly.",
        { delay: 22 }
      );
    }
  },
  {
    id: "saved-profile",
    narration:
      "Click save, and your profile is stored locally in your browser. No account, and no tracking.",
    async run({ helpers }) {
      await helpers.clickSelector("#save-profile-btn");
      await helpers.waitFor(".profile-card");
      await helpers.scrollTo(".profile-card");
      await helpers.moveTo(".profile-card");
      await helpers.pause(500);
    }
  },
  {
    id: "pricing",
    narration:
      "When you switch AI models, Bridge Chat carries the conversation with you. Pro unlocks for one rupee.",
    async run({ page, helpers, urls }) {
      await page.goto(urls.website, { waitUntil: "domcontentloaded" });
      await helpers.scrollTo("#pricing .pricing-card-pro");
      await helpers.moveTo("#pricing .pricing-card-pro .pricing-price");
      await helpers.pause(500);
      await helpers.moveTo("#pricing .pricing-card-pro");
    }
  },
  {
    id: "close",
    narration:
      "Install it, save a profile, and inject it into ChatGPT, Claude, or Gemini. Thanks for watching.",
    async run({ page, helpers, urls }) {
      await page.goto(urls.website, { waitUntil: "domcontentloaded" });
      await helpers.scrollTo("#how-it-works .step-card");
      await helpers.moveTo("#how-it-works .step-card");
      await helpers.pause(400);
      await helpers.clickSelector(".hero .btn-primary");
    }
  }
];
