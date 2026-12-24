import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Converter, Notes, ToolLinks } from "@/components/tool";
import { AppData, pageMetadata } from "@/lib/seo";
import { SOURCES, TOOLS } from "@/lib/tools";

const ALL = [...TOOLS, ...SOURCES];

interface Props { params: Promise<{ tool: string }> }

export const dynamicParams = false;
export const generateStaticParams = () => ALL.map(({ slug }) => ({ tool: slug }));
const find = async (props: Props) => { const { tool } = await props.params; return ALL.find(({ slug }) => slug === tool) ?? notFound(); };

export async function generateMetadata(props: Props): Promise<Metadata> {
  const tool = await find(props);
  return pageMetadata(tool.title, tool.description, tool.slug);
}

export default async function ToolPage(props: Props) {
  const tool = await find(props);
  return (
    <div className="px-4 pt-14 sm:px-8 sm:pt-20">
      <div className="pb-9 text-center sm:pb-12">
        <h1 className="font-display text-[clamp(2.4rem,6.5vw,4.25rem)] leading-none font-medium tracking-[-0.055em]">{tool.heading}</h1>
        <p className="mx-auto max-w-md pt-5 text-balance text-muted sm:text-[17px]">{tool.lead}</p>
      </div>
      <Converter key={tool.slug} preset={tool.preset} accept={tool.accept} watch={tool.watch} />
      <Notes title={`About the ${tool.heading}`} notes={tool.notes} />
      <ToolLinks current={tool.slug} />
      <AppData name={`DROP ${tool.name}`} description={tool.description} slug={tool.slug} />
    </div>
  );
}
