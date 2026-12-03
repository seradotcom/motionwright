import {expect,test} from "@playwright/test";
import {proposalButton as button,readStudioProject} from "./support/scopedPaintMotionJourney";
test("Save and reopen a bounded music source window without pretending to render audio",async({page})=>{
  await page.goto("/");
  const before=await readStudioProject(page);
  const [otherProfile,profile]=before.deliverables;
  const music=before.assets.find(a=>a.media_type==="audio/wav")!;
  const panel=page.getByRole("region",{name:"Original three-bus native PCM audition",exact:true});
  const open=async(profileId=profile.id)=>{
    await button(page,"Audio").click();
    const expand=panel.getByRole("button",{name:/original source mix/});
    if(await expand.getAttribute("aria-expanded")!=="true") await expand.click();
    await panel.getByLabel("Delivery language / profile",{exact:true}).selectOption(profileId);
  };
  await open();
  await panel.getByLabel("Enable original mix recipe",{exact:true}).check();
  await panel.getByLabel("Original music asset",{exact:true}).selectOption(music.id);
  const offset=panel.getByLabel("Music source start sample",{exact:true});
  const save=panel.getByRole("button",{name:"Save original mix recipe",exact:true});
  await offset.fill("1e");
  await expect(save).toBeDisabled();
  await button(page,"Canvas").click();await open();
  await expect(offset).toHaveValue("1e");
  await offset.fill("48000");
  await expect(save).toBeEnabled();await save.click();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r"+(before.revision+1));
  const after=await readStudioProject(page);
  expect(after.production_design?.delivery_recipes?.[profile.id].original_mix).toMatchObject({music_asset_id:music.id,music_source_start_sample:48000});
  expect(after.scenes).toEqual(before.scenes);expect(after.assets).toEqual(before.assets);expect(after.audio).toEqual(before.audio);
  await open(otherProfile.id);
  await panel.getByLabel("Enable original mix recipe",{exact:true}).check();
  await panel.getByLabel("Original music asset",{exact:true}).selectOption(music.id);
  await offset.fill("24000");
  await save.click();
  const revision=page.locator(".command-bar .revision-chip");
  await expect(revision).toHaveText("r"+(after.revision+1));
  const withBoth=await readStudioProject(page);

  await button(page,"Canvas").click();
  await page.getByLabel("Editor preview timebase",{exact:true}).selectOption(profile.id);
  const lane=page.getByRole("button",{name:/^music: Music intent/}).and(page.locator('[data-start="0/1"]'));
  await expect(lane).toHaveAttribute("data-source-id",profile.id);
  await lane.press("Enter");
  await page.getByRole("button",{name:/^(Edit music source window|Open audio editor)$/}).click();
  await expect(panel.getByLabel("Delivery language / profile",{exact:true})).toHaveValue(profile.id);
  await expect(offset).toHaveValue("48000");
  await expect(offset).toBeFocused();
  expect(await readStudioProject(page)).toEqual(withBoth);
  await expect(panel.getByLabel("Saved music source window",{exact:true})).toContainText("48000");
  await expect(panel.getByRole("button",{name:"Create local original PCM audition",exact:true})).toBeDisabled();

  await offset.fill("96000");
  await save.click();
  await expect(revision).toHaveText("r"+(withBoth.revision+1));
  const slipped=await readStudioProject(page);
  expect(slipped.production_design?.delivery_recipes?.[profile.id].original_mix?.music_source_start_sample).toBe(96000);
  expect(slipped.production_design?.delivery_recipes?.[otherProfile.id]).toEqual(withBoth.production_design?.delivery_recipes?.[otherProfile.id]);
  expect(slipped.scenes).toEqual(before.scenes);
  expect(slipped.audio).toEqual(before.audio);

  await panel.getByLabel("SFX gain dB",{exact:true}).fill("-6");
  await save.click();
  await expect(revision).toHaveText("r"+(slipped.revision+1));
  const adjusted=await readStudioProject(page);

  const undo=panel.getByRole("button",{name:"Restore previous music source window",exact:true});
  await expect(undo).toBeEnabled();
  await open(otherProfile.id);
  await expect(undo).toHaveCount(0);
  await open();
  await expect(undo).toBeEnabled();
  await offset.fill("97000");
  await expect(undo).toHaveCount(0);
  await offset.fill("96000");
  await expect(undo).toBeEnabled();
  expect(await readStudioProject(page)).toEqual(adjusted);
  await undo.click();
  await expect(revision).toHaveText("r"+(adjusted.revision+1));
  await expect(offset).toHaveValue("48000");
  const undone=await readStudioProject(page);
  expect(undone.production_design?.delivery_recipes?.[profile.id].original_mix).toEqual({
    ...adjusted.production_design!.delivery_recipes![profile.id].original_mix,
    music_source_start_sample:48000,
  });
  expect(undone.production_design?.delivery_recipes?.[otherProfile.id]).toEqual(withBoth.production_design?.delivery_recipes?.[otherProfile.id]);
  expect(undone.scenes).toEqual(adjusted.scenes);
  expect(undone.audio).toEqual(adjusted.audio);

  await offset.fill("");await save.click();
  await expect(revision).toHaveText("r"+(undone.revision+1));
  const cleared=await readStudioProject(page);
  expect(Object.hasOwn(cleared.production_design!.delivery_recipes![profile.id].original_mix!,"music_source_start_sample")).toBe(false);
  expect(cleared.assets).toEqual(before.assets);
});
