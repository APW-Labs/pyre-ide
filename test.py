class Tree:
    def __init__(self, data, left, right):
        self.data = data
        self.left = left
        self.right = right

        a: int = int(input("enter a string: "))
        b: int = int(input("enter b string: "))

        print(max(a, b))