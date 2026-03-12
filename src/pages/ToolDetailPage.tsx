// src/pages/ToolDetailPage.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, useOutletContext, Navigate } from 'react-router-dom';
import { ArrowLeft, Loader2, Wrench } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { Tool, UserProfile } from '../types';
import { LlmoToolPage } from '../components/LlmoToolPage';
import { PageSpeedToolPage } from '../components/PageSpeedToolPage';
import { SuggestKeywordToolPage } from '../components/SuggestKeywordToolPage';
import { SiteUrlFetcherToolPage } from '../components/SiteUrlFetcherToolPage';
import { DomainAggregatorToolPage } from '../components/DomainAggregatorToolPage';
import { LlmResponseGeneratorToolPage } from '../components/LlmResponseGeneratorToolPage';
import { KeywordToPromptToolPage } from '../components/KeywordToPromptToolPage';


interface OutletContextType {
  currentUser: UserProfile | null;
}

export const ToolDetailPage: React.FC = () => {
  const { toolId } = useParams<{ toolId: string }>();
  const navigate = useNavigate();
  const { currentUser } = useOutletContext<OutletContextType>();

  // 笘・菫ｮ豁｣: useState 繧呈擅莉ｶ莉倥″return縺ｮ蜑阪↓驟咲ｽｮ・・eact Hooks 繝ｫ繝ｼ繝ｫ貅匁侠・・  const [tool, setTool] = useState<Tool | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  // 笘・菫ｮ豁｣: fetchTool 繧・useCallback 縺ｧ螳牙ｮ壼喧
  const fetchTool = useCallback(async (id: string) => {
    try {
      const { data, error } = await supabase
        .from('tools')
        .select('*')
        .eq('tool_id', id)
        .single();

      if (error) throw error;
      setTool(data);
    } catch (err) {
      console.error('Error fetching tool:', err);
      setError('繝・・繝ｫ縺瑚ｦ九▽縺九ｊ縺ｾ縺帙ｓ縺ｧ縺励◆');
    } finally {
      setIsLoading(false);
    }
  }, []);

  // 笘・菫ｮ豁｣: fetchTool 繧剃ｾ晏ｭ倬・蛻励↓霑ｽ蜉
  useEffect(() => {
    if (toolId) {
      fetchTool(toolId);
    }
  }, [toolId, fetchTool]);

  const handleBack = () => {
    navigate('/tools');
  };

  // 笘・菫ｮ豁｣: Navigate 繧・hooks 縺ｮ蠕後↓驟咲ｽｮ・・eact Hooks 繝ｫ繝ｼ繝ｫ貅匁侠・・  if (toolId === 'pptx-generator') {
    return <Navigate to="/pptx-generator" replace />;
  }

  if (isLoading) {
    return (
      <div className="h-full flex items-center justify-center">
        <Loader2 size={32} className="text-indigo-600 animate-spin" />
      </div>
    );
  }

  if (error || !tool) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8">
        <Wrench size={48} className="text-gray-300 mb-4" />
        <p className="text-gray-500 mb-4">{error || '繝・・繝ｫ縺瑚ｦ九▽縺九ｊ縺ｾ縺帙ｓ縺ｧ縺励◆'}</p>
        <button
          onClick={handleBack}
          className="flex items-center gap-2 text-indigo-600 hover:text-indigo-700"
        >
          <ArrowLeft size={20} />
          繝・・繝ｫ荳隕ｧ縺ｫ謌ｻ繧・        </button>
      </div>
    );
  }

  // =============================================
  // 繝・・繝ｫ蝗ｺ譛峨・繝壹・繧ｸ繧定｡ｨ遉ｺ
  // =============================================

  // LLMO邁｡譏楢ｨ蜿顔紫隱ｿ譟ｻ
  if (tool.tool_id === 'llmo-mention-survey' && currentUser) {
    return (
      <LlmoToolPage
        onBack={handleBack}
        currentUser={currentUser}
      />
    );
  }

  // PageSpeed Insights 隱ｿ譟ｻ
  if (tool.tool_id === 'pagespeed-insight' && currentUser) {
    return (
      <PageSpeedToolPage
        onBack={handleBack}
        currentUser={currentUser}
      />
    );
  }

  // 繧ｵ繧ｸ繧ｧ繧ｹ繝医く繝ｼ繝ｯ繝ｼ繝牙叙蠕・  if (tool.tool_id === 'suggest-keyword' && currentUser) {
    return (
      <SuggestKeywordToolPage
        onBack={handleBack}
        currentUser={currentUser}
      />
    );
  }

  // 繧ｵ繧､繝・RL蜿門ｾ・  if (tool.tool_id === 'site-url-fetcher' && currentUser) {
    return (
      <SiteUrlFetcherToolPage
        onBack={handleBack}
        currentUser={currentUser}
      />
    );
  }

  // 蜷ｫ譛峨ラ繝｡繧､繝ｳ髮・ｨ・  if (tool.tool_id === 'domain-aggregator' && currentUser) {
    return (
      <DomainAggregatorToolPage
        onBack={handleBack}
        currentUser={currentUser}
      />
    );
  }

  // LLM蝗樒ｭ皮函謌・  if (tool.tool_id === 'llm-response-generator' && currentUser) {
    return (
      <LlmResponseGeneratorToolPage
        onBack={handleBack}
        currentUser={currentUser}
      />
  // 繧ｭ繝ｼ繝ｯ繝ｼ繝峨°繧峨・繝ｭ繝ｳ繝励ヨ逕滓・
  if (tool.tool_id === 'keyword-to-prompt' && currentUser) {
    return (
      <KeywordToPromptToolPage
        onBack={handleBack}
        currentUser={currentUser}
      />
    );
  }

  // =============================================
  // 繝・ヵ繧ｩ繝ｫ繝医・繝・・繝ｫ隧ｳ邏ｰ繝壹・繧ｸ
  // =============================================

  return (
    <div className="h-full overflow-y-auto p-4 md:p-8 bg-[#f3f4f6]">
      <div className="max-w-4xl mx-auto">

        {/* 謌ｻ繧九・繧ｿ繝ｳ */}
        <button
          onClick={handleBack}
          className="flex items-center gap-2 text-gray-500 hover:text-gray-700 mb-6 transition-colors"
        >
          <ArrowLeft size={20} />
          <span>繝・・繝ｫ荳隕ｧ縺ｫ謌ｻ繧・/span>
        </button>

        {/* 繝・・繝ｫ諠・ｱ */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6 md:p-8">
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900 mb-4">
            {tool.name}
          </h1>

          <p className="text-gray-600 mb-6">
            {tool.description || '隱ｬ譏弱・縺ゅｊ縺ｾ縺帙ｓ'}
          </p>

          {/* 繧ｿ繧ｰ */}
          <div className="space-y-3 mb-8">
            {tool.products.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm text-gray-500">繝励Ο繝繧ｯ繝・</span>
                {tool.products.map(p => (
                  <span key={p} className="px-3 py-1 rounded-full text-xs font-semibold bg-blue-500 text-white">
                    {p}
                  </span>
                ))}
              </div>
            )}
            {tool.tasks.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm text-gray-500">讌ｭ蜍・</span>
                {tool.tasks.map(t => (
                  <span key={t} className="px-3 py-1 rounded-full text-xs font-medium bg-gray-100 text-gray-600 border border-gray-200">
                    {t}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* 繧ｹ繝・・繧ｿ繧ｹ */}
          <div className="p-4 bg-gray-50 rounded-lg">
            <p className="text-sm text-gray-500">
              繧ｹ繝・・繧ｿ繧ｹ:
              <span className={`ml-2 font-medium ${
                tool.status === 'active' ? 'text-green-600' :
                tool.status === 'development' ? 'text-amber-600' :
                'text-red-600'
              }`}>
                {tool.status === 'active' ? '蛻ｩ逕ｨ蜿ｯ閭ｽ' :
                 tool.status === 'development' ? '髢狗匱荳ｭ' :
                 '繝｡繝ｳ繝・リ繝ｳ繧ｹ荳ｭ'}
              </span>
            </p>
          </div>

          {/* 莉雁ｾ後％縺薙↓繝・・繝ｫ蝗ｺ譛峨・讖溯・繧定ｿｽ蜉 */}
          <div className="mt-8 p-6 bg-indigo-50 rounded-lg text-center">
            <p className="text-indigo-600">
              縺薙・繝・・繝ｫ縺ｮ隧ｳ邏ｰ讖溯・縺ｯ貅門ｙ荳ｭ縺ｧ縺・            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
