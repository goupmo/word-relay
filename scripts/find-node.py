# Prints the centre "x y" of the first UI node whose text or description is one of the given labels.
import re
import sys
import xml.etree.ElementTree as ET

for node in ET.parse(sys.argv[1]).iter('node'):
    if node.get('text') in sys.argv[2:] or node.get('content-desc') in sys.argv[2:]:
        x1, y1, x2, y2 = map(int, re.findall(r'\d+', node.get('bounds')))
        print((x1 + x2) // 2, (y1 + y2) // 2)
        sys.exit(0)
sys.exit(1)
