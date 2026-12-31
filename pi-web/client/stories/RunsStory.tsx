import { RunsSettings, RunsView } from '../chat/Runs.view';
import { useStoryRuns, type RunScenario } from './runs-fixture';

export type RunsStoryProps = { scenario?: RunScenario; global?: boolean; width?: number; height?: number; settings?: boolean };
function Scenario({ scenario = 'global', global = true, width, height, settings = false }: RunsStoryProps) {
  const model = useStoryRuns(scenario, global);
  return <div style={{ width: width ?? '100%', maxWidth: '100%', minHeight: height ?? '100vh', margin: '0 auto', overflowWrap: 'anywhere' }}>
    {settings ? <div style={{ padding: 24, maxWidth: 760 }}><RunsSettings model={model} /></div> : <RunsView model={model} global={global} />}
  </div>;
}
export function RunsStory(props: RunsStoryProps) { return <Scenario key={`${props.scenario}:${props.global}`} {...props} />; }
