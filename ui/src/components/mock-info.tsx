import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

/** Small, keyboard/screen-reader reachable disclosure; never a repeated banner. */
export function MockInfo({ group, detail }: { group: string; detail: string }) {
  const [open, setOpen] = useState(false);

  return <View className="px-2 py-1">
    <Pressable accessibilityRole="button" accessibilityLabel={`${group} preview information`}
      accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)}
      className="rounded-full px-2 py-1 active:bg-muted">
      <Text className="text-muted-foreground text-xs">ⓘ</Text>
    </Pressable>
    {open && <Text className="text-muted-foreground text-xs max-w-sm">{detail}</Text>}
  </View>;
}
