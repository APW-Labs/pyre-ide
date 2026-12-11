class Node:
    def __init__(self, data):
        self.data = data
        self.left = None
        self.right = None

node: Node = Node(5)
node.left = Node(4)
node.right = Node(2)

def preorder_traversal(root):
    if root is None:
        return
    
    print(root.data, end=" ")       # 1. Visit Root
    preorder_traversal(root.left)  # 2. Traverse Left
    preorder_traversal(root.right) # 3. Traverse Right

preorder_traversal(node)