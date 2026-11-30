import {expect,test} from "@playwright/test";
import {readStudioProject} from "./support/scopedPaintMotionJourney";

// The explicitly labelled browser demo has only one GLB metadata asset.
// Its UI can reject a missing alternative, but cannot prove CAS retention.
test("Source relink never substitutes an incompatible browser-demo asset",async({page})=>{
  await page.goto("/");
  await expect(page.locator(".sdk-chip")).toHaveText("Browser preview");
  await page.getByRole("button",{name:"Production",exact:true}).click();
  await page.getByRole("button",{name:"Native sources",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Native source capsules",exact:true})).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("combobox",{name:"Source capsule to save",exact:true})).toBeFocused();
  await page.getByRole("combobox",{name:"Imported source asset",exact:true}).selectOption({label:"native-demo.glb"});
  await page.getByRole("button",{name:"Attach source to scene",exact:true}).click();
  const panel=page.getByRole("region",{name:"Relink saved source",exact:true});
  await expect(panel).toContainText("Current source: native-demo.glb");
  const saved=await readStudioProject(page);
  await expect(panel.getByLabel("Replacement retained source",{exact:true})).toHaveCount(0);
  await expect(panel.getByRole("status")).toContainText("No matching replacement");
  await expect(panel.getByRole("button",{name:"Relink saved source",exact:true})).toHaveCount(0);
  const identity=panel.getByText("File identity",{exact:true});
  await expect(panel.getByText("Saved source SHA-256",{exact:true})).toBeHidden();
  await identity.press("Enter");
  await expect(panel.getByText("Saved source SHA-256",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Production plan",exact:true}).click();
  await page.getByRole("button",{name:"Native sources",exact:true}).click();
  await expect(panel.getByRole("button",{name:"Relink saved source",exact:true})).toHaveCount(0);
  const capsule=saved.production_design!.capsules.find(item=>
    saved.assets.some(asset=>asset.id===item.source_asset_id && asset.name==="native-demo.glb"))!;
  const capsuleCard=page.getByRole("article",{name:capsule.label,exact:true});
  await page.setViewportSize({width:390,height:844});
  await expect(capsuleCard.getByText("native-demo.glb",{exact:true})).toBeVisible();
  const cardDigest=capsuleCard.getByText(capsule.source_sha256,{exact:true});
  await expect(cardDigest).toBeHidden();
  await capsuleCard.getByText("File identity",{exact:true}).press("Enter");
  await expect(cardDigest).toBeVisible();
  await expect.poll(()=>capsuleCard.evaluate(card=>card.scrollWidth-card.clientWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({width:1440,height:940});
  const exactButton=(name:string)=>page.getByRole("button",{name,exact:true});
  const clock=page.getByTitle("Go to timecode");
  const time=await clock.innerText();
  const picker=page.getByRole("combobox",{name:"Source capsule to save",exact:true});
  await exactButton("Media").click();
  const search=page.getByRole("searchbox",{name:"Find assets",exact:true});
  await search.fill("native-demo");
  const mediaSource=exactButton("Open native source "+capsule.label);
  await mediaSource.click();
  await expect(picker).toBeFocused();
  await expect(picker).toHaveValue(capsule.id);
  await exactButton("Back to Media").click();
  await expect(mediaSource).toBeFocused();
  await expect(search).toHaveValue("native-demo");
  await expect(clock).toHaveText(time);

  await exactButton("Timeline").click();
  const timelineSource=exactButton("Open native sources");
  await timelineSource.click();
  await expect(picker).toBeFocused();
  await expect(picker).toHaveValue(capsule.id);
  await exactButton("Back to Timeline").click();
  await expect(timelineSource).toBeFocused();
  await expect(clock).toHaveText(time);
  expect(await readStudioProject(page)).toEqual(saved);
});
