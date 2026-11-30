-- 0007_seedance_family.sql
-- The complete Dreamina Seedance family in the model registry.
--
-- Model IDs are the official BytePlus ModelArk identifiers. Never invent one:
-- a wrong id fails at the provider and would be indistinguishable from an
-- outage. Sources: docs.byteplus.com/en/docs/modelark/video-generation-tutorial
-- (capability matrix) and .../modelark/seedance-1-5-pro.
--
-- Capability differences are data, not code: a future version is a new row.
-- Every row is seeded disabled and unverified, so nothing is offered for
-- generation until the owner enables it AND its integration is verified
-- against the live provider.

select set_config('app.system', 'on', true);

-- ---------------------------------------------------------------------------
-- capability metadata (per model, so versions never share a blanket setting)
-- ---------------------------------------------------------------------------
alter table model_registry add column if not exists version text;
alter table model_registry add column if not exists description_ar text;
alter table model_registry add column if not exists description_en text;
alter table model_registry add column if not exists docs_url text;
alter table model_registry add column if not exists sort_order integer not null default 100;
alter table model_registry add column if not exists supports_first_last_frame boolean not null default false;
alter table model_registry add column if not exists supports_reference_video boolean not null default false;
alter table model_registry add column if not exists supports_reference_audio boolean not null default false;
alter table model_registry add column if not exists supports_generate_audio boolean not null default false;
alter table model_registry add column if not exists supports_edit_video boolean not null default false;
alter table model_registry add column if not exists supports_extend_video boolean not null default false;
alter table model_registry add column if not exists supports_draft_mode boolean not null default false;
-- A model is only offered for real generation after a live provider test.
alter table model_registry add column if not exists integration_verified boolean not null default false;
alter table model_registry add column if not exists verified_at timestamptz;
alter table model_registry add column if not exists verified_by uuid references users(id) on delete set null;

create index if not exists model_registry_provider_sort_idx on model_registry (provider_key, sort_order);

-- ---------------------------------------------------------------------------
-- provider endpoint (public base URL, never a credential)
-- ---------------------------------------------------------------------------
update provider_config
   set base_url = 'https://ark.ap-southeast.bytepluses.com/api/v3',
       notes = 'Dreamina Seedance family via BytePlus ModelArk. Text/analysis models stay under the gemini provider.'
 where provider_key = 'seedance'
   and (base_url is null or base_url = '');

-- The previously seeded 'seedance-1-0-pro' was not an official ModelArk id.
-- Rename the row in place so its history is preserved instead of deleting it.
update model_registry m
   set model_id = 'seedance-1-0-pro-250528',
       is_enabled = false,
       integration_verified = false,
       updated_at = now()
 where m.provider_key = 'seedance'
   and m.model_id = 'seedance-1-0-pro'
   and not exists (
     select 1 from model_registry x
      where x.provider_key = 'seedance' and x.model_id = 'seedance-1-0-pro-250528'
   );

-- ---------------------------------------------------------------------------
-- the seven official versions
-- ---------------------------------------------------------------------------
insert into model_registry (
  provider_key, model_id, display_name, version, capability,
  description_ar, description_en, docs_url,
  min_duration_seconds, max_duration_seconds, supported_durations,
  supports_image_to_video, supports_reference_images,
  supports_first_last_frame, supports_reference_video, supports_reference_audio,
  supports_generate_audio, supports_edit_video, supports_extend_video, supports_draft_mode,
  credit_cost, is_enabled, sort_order, config
)
values
  -- 1) Dreamina Seedance 2.5
  ('seedance', 'dreamina-seedance-2-5-260628', 'Dreamina Seedance 2.5', '2.5', 'video',
   'أحدث إصدار: فيديو حتى 4K بصوت أصلي، ومراجع بصرية وصوتية متعددة، وتحرير وتمديد المشاهد.',
   'Newest release: up to 4K video with native audio, multi-modal references (image/video/audio), plus video editing and shot extension.',
   'https://docs.byteplus.com/en/docs/modelark/video-generation-tutorial',
   4, 30, '{4,5,6,8,10,12,15,20,25,30}',
   true, true, true, true, true, true, true, true, true,
   480, false, 10,
   '{"resolutions":["480p","720p","1080p","4k"],"aspect_ratios":["21:9","16:9","4:3","1:1","3:4","9:16"],"frame_rate":24,"output_formats":["mp4","mov"],"duration_range":[4,30],"combined_references":true,"return_last_frame":true,"max_reference_images":9}'::jsonb),

  -- 2) Dreamina Seedance 2.0
  ('seedance', 'dreamina-seedance-2-0-260128', 'Dreamina Seedance 2.0', '2.0', 'video',
   'جيل ثانٍ متعدد الوسائط: 4K، صوت أصلي، مراجع صور/فيديو/صوت، تحرير وتمديد المشاهد.',
   'Second generation: 4K, native audio, image/video/audio references, video editing and shot extension.',
   'https://docs.byteplus.com/en/docs/modelark/video-generation-tutorial',
   4, 15, '{4,5,6,8,10,12,15}',
   true, true, true, true, true, true, true, true, false,
   340, false, 20,
   '{"resolutions":["480p","720p","1080p","4k"],"aspect_ratios":["21:9","16:9","4:3","1:1","3:4","9:16"],"frame_rate":24,"output_formats":["mp4"],"duration_range":[4,15],"combined_references":true,"return_last_frame":true,"max_reference_images":9,"reference_audio_requires_visual_reference":true}'::jsonb),

  -- 3) Dreamina Seedance 2.0 Fast
  ('seedance', 'dreamina-seedance-2-0-fast-260128', 'Dreamina Seedance 2.0 Fast', '2.0 Fast', 'video',
   'نفس قدرات 2.0 بسرعة أعلى ودقة حتى 720p، مناسب للمسودات والتجارب السريعة.',
   'Same capabilities as 2.0 at higher speed and up to 720p, suited to drafts and rapid iteration.',
   'https://docs.byteplus.com/en/docs/modelark/video-generation-tutorial',
   4, 15, '{4,5,6,8,10,12,15}',
   true, true, true, true, true, true, true, true, false,
   240, false, 30,
   '{"resolutions":["480p","720p"],"aspect_ratios":["21:9","16:9","4:3","1:1","3:4","9:16"],"frame_rate":24,"output_formats":["mp4"],"duration_range":[4,15],"combined_references":true,"return_last_frame":true,"max_reference_images":9,"reference_audio_requires_visual_reference":true}'::jsonb),

  -- 4) Dreamina Seedance 2.0 Mini
  ('seedance', 'dreamina-seedance-2-0-mini-260615', 'Dreamina Seedance 2.0 Mini', '2.0 Mini', 'video',
   'أخف إصدارات الجيل الثاني: دقة حتى 720p وتكلفة أقل مع نفس المراجع والصوت.',
   'Lightest second-generation model: up to 720p at lower cost with the same references and audio.',
   'https://docs.byteplus.com/en/docs/modelark/video-generation-tutorial',
   4, 15, '{4,5,6,8,10,12,15}',
   true, true, true, true, true, true, true, true, false,
   160, false, 40,
   '{"resolutions":["480p","720p"],"aspect_ratios":["21:9","16:9","4:3","1:1","3:4","9:16"],"frame_rate":24,"output_formats":["mp4"],"duration_range":[4,15],"combined_references":true,"return_last_frame":true,"max_reference_images":9,"reference_audio_requires_visual_reference":true}'::jsonb),

  -- 5) Seedance 1.5 Pro
  ('seedance', 'seedance-1-5-pro-251215', 'Seedance 1.5 Pro', '1.5 Pro', 'video',
   'توليد صوت وصورة أصلي متزامن مع حوار متعدد اللغات، وإطار أول/أخير حتى 1080p.',
   'Native joint audio-video generation with multilingual dialogue and first/last frame control up to 1080p.',
   'https://docs.byteplus.com/en/docs/modelark/seedance-1-5-pro',
   4, 12, '{4,5,6,8,10,12}',
   true, true, true, false, false, true, false, false, false,
   220, false, 50,
   '{"resolutions":["480p","720p","1080p"],"aspect_ratios":["21:9","16:9","4:3","1:1","3:4","9:16"],"frame_rate":24,"output_formats":["mp4"],"duration_range":[4,12],"native_audio":true,"dialogue_languages":["zh","en","ja","ko","es","id"]}'::jsonb),

  -- 6) Seedance 1.0 Pro
  ('seedance', 'seedance-1-0-pro-250528', 'Seedance 1.0 Pro', '1.0 Pro', 'video',
   'إصدار مستقر عالي الجودة: نص إلى فيديو وصورة إلى فيديو مع إطار أول وأخير حتى 1080p.',
   'Stable high-quality release: text-to-video and image-to-video with first and last frame up to 1080p.',
   'https://docs.byteplus.com/en/docs/modelark/video-generation-tutorial',
   2, 12, '{2,4,5,6,8,10,12}',
   true, false, true, false, false, false, false, false, false,
   180, false, 60,
   '{"resolutions":["480p","720p","1080p"],"aspect_ratios":["21:9","16:9","4:3","1:1","3:4","9:16"],"frame_rate":24,"output_formats":["mp4"],"duration_range":[2,12],"offline_inference":true}'::jsonb),

  -- 7) Seedance 1.0 Pro Fast
  ('seedance', 'seedance-1-0-pro-fast-251015', 'Seedance 1.0 Pro Fast', '1.0 Pro Fast', 'video',
   'أسرع إصدارات 1.0: نص إلى فيديو وصورة إلى فيديو بإطار أول فقط، حتى 1080p.',
   'Fastest 1.0 release: text-to-video and first-frame image-to-video only, up to 1080p.',
   'https://docs.byteplus.com/en/docs/modelark/video-generation-tutorial',
   2, 12, '{2,4,5,6,8,10,12}',
   true, false, false, false, false, false, false, false, false,
   120, false, 70,
   '{"resolutions":["480p","720p","1080p"],"aspect_ratios":["21:9","16:9","4:3","1:1","3:4","9:16"],"frame_rate":24,"output_formats":["mp4"],"duration_range":[2,12],"offline_inference":true}'::jsonb)
on conflict (provider_key, model_id) do update set
  display_name = excluded.display_name,
  version = excluded.version,
  capability = excluded.capability,
  description_ar = excluded.description_ar,
  description_en = excluded.description_en,
  docs_url = excluded.docs_url,
  min_duration_seconds = excluded.min_duration_seconds,
  max_duration_seconds = excluded.max_duration_seconds,
  supported_durations = excluded.supported_durations,
  supports_image_to_video = excluded.supports_image_to_video,
  supports_reference_images = excluded.supports_reference_images,
  supports_first_last_frame = excluded.supports_first_last_frame,
  supports_reference_video = excluded.supports_reference_video,
  supports_reference_audio = excluded.supports_reference_audio,
  supports_generate_audio = excluded.supports_generate_audio,
  supports_edit_video = excluded.supports_edit_video,
  supports_extend_video = excluded.supports_extend_video,
  supports_draft_mode = excluded.supports_draft_mode,
  sort_order = excluded.sort_order,
  config = excluded.config,
  updated_at = now();
-- is_enabled, credit_cost and integration_verified are owner decisions and are
-- intentionally NOT overwritten by re-running this migration.
