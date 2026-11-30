-- 0003_seed.sql
-- Reference data. Everything here is editable from the Owner Center at runtime;
-- seeding only provides a working starting point.

-- Migrations run as the table owner with RLS forced, so switch to trusted context.
select set_config('app.system', 'on', true);

insert into plans (code, name_ar, name_en, description_ar, description_en, price_cents, monthly_credits, max_projects, max_episodes_per_project, max_video_seconds, features, sort_order)
values
  ('free', 'المجاني', 'Free', 'بداية استكشاف المنصة', 'Start exploring the platform', 0, 200, 2, 1, 30,
   '{"watermark": true, "concurrent_jobs": 1}'::jsonb, 10),
  ('starter', 'البداية', 'Starter', 'للمبدعين الأفراد', 'For individual creators', 1900, 1500, 10, 5, 300,
   '{"watermark": false, "concurrent_jobs": 2}'::jsonb, 20),
  ('studio', 'الاستوديو', 'Studio', 'لفرق الإنتاج الصغيرة', 'For small production teams', 4900, 4500, 40, 20, 1200,
   '{"watermark": false, "concurrent_jobs": 4}'::jsonb, 30),
  ('enterprise', 'المؤسسات', 'Enterprise', 'إنتاج سينمائي موسّع', 'Large scale cinematic production', 19900, 20000, null, null, null,
   '{"watermark": false, "concurrent_jobs": 8}'::jsonb, 40)
on conflict (code) do nothing;

-- Providers are seeded disabled and without credentials: they report
-- "Not configured" until the owner supplies real server-side credentials.
insert into provider_config (provider_key, display_name, category, adapter, base_url, credential_env_var, is_enabled, notes)
values
  ('gemini', 'Google Gemini (text)', 'llm', 'gemini', 'https://generativelanguage.googleapis.com', 'GEMINI_API_KEY', false,
   'Text/analysis only. Gemini text models are never used as video engines.'),
  ('veo', 'Google Veo (video)', 'video', 'veo', 'https://generativelanguage.googleapis.com', 'GEMINI_API_KEY', false,
   'Veo video generation. Requires a Gemini API key with Veo access.'),
  ('seedance', 'Seedance (video)', 'video', 'seedance', null, 'SEEDANCE_API_KEY', false,
   'Seedance video generation. Base URL and credentials must be configured.'),
  ('openai_image', 'OpenAI Images', 'image', 'openai_image', 'https://api.openai.com', 'IMAGE_PROVIDER_API_KEY', false,
   'Image generation and editing.'),
  ('elevenlabs', 'ElevenLabs (voice)', 'audio', 'elevenlabs', 'https://api.elevenlabs.io', 'TTS_PROVIDER_API_KEY', false,
   'Multilingual voice synthesis (Arabic and English).'),
  ('openai_llm', 'OpenAI (text)', 'llm', 'openai_llm', 'https://api.openai.com', 'LLM_API_KEY', false,
   'Script, breakdown and direction assistance.')
on conflict (provider_key) do nothing;

insert into model_registry (provider_key, model_id, display_name, capability, min_duration_seconds, max_duration_seconds, supported_durations, supports_reference_images, supports_image_to_video, credit_cost, config)
values
  ('gemini', 'gemini-2.5-pro', 'Gemini 2.5 Pro', 'text', null, null, '{}', true, false, 10, '{"purpose": "reasoning"}'::jsonb),
  ('gemini', 'gemini-2.5-flash', 'Gemini 2.5 Flash', 'text', null, null, '{}', true, false, 4, '{"purpose": "fast"}'::jsonb),
  ('veo', 'veo-3.1', 'Veo 3.1', 'video', 8, 8, '{8}', true, true, 240, '{"shot_based": true}'::jsonb),
  ('seedance', 'seedance-1-0-pro', 'Seedance 1.0 Pro', 'video', 5, 10, '{5,10}', true, true, 140, '{"shot_based": true}'::jsonb),
  ('openai_image', 'gpt-image-1', 'GPT Image 1', 'image', null, null, '{}', true, false, 40, '{}'::jsonb),
  ('elevenlabs', 'eleven_multilingual_v2', 'Eleven Multilingual v2', 'audio', null, null, '{}', false, false, 30, '{"languages": ["ar", "en"]}'::jsonb)
on conflict (provider_key, model_id) do nothing;

insert into system_settings (key, value) values
  ('credits.signup_grant', '200'::jsonb),
  ('video.supported_durations', '[8, 15, 30, 45, 60]'::jsonb),
  ('video.max_shot_seconds', '8'::jsonb),
  ('video.duration_policy', '"decompose"'::jsonb),
  ('signup.enabled', 'true'::jsonb),
  ('platform.name', '"ROFI CINEMA AI"'::jsonb),
  ('platform.default_locale', '"ar"'::jsonb),
  ('jobs.worker_concurrency', '2'::jsonb)
on conflict (key) do nothing;
